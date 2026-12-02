"use client";

import { useEffect, useReducer, useRef, useState } from "react";
import { ErrorAlert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { CandidateButton } from "@/components/ui/candidate-button";
import { ConfirmModal } from "@/components/ui/confirm-modal";
import { RequestIdLine } from "@/components/ui/request-id-line";
import { requestIdOf } from "@/lib/api";
import { noticeExtractApi } from "@/lib/endpoints";
import {
  fillErrorKind,
  type FillErrorKind,
  type FillPerson,
  type FillGuest,
  type FillPlan,
  planFill,
} from "@/lib/notice-fill";
import { initialReview, reviewKey, reviewReducer, type ReviewState } from "@/lib/notice-review";
import type { NoticeUnmatchedReason } from "@/lib/types";
import { useFormat, useNames, useT } from "@/providers/locale-provider";
import { GroupCard } from "./notice-group-card";
import { ReviewCard, ReviewHeading, ReviewInstruction, useCandidateDetail } from "./notice-review";

/** A notice line handed to the guest-officer fields ("অতিথি হিসেবে যোগ করুন"). */
export interface GuestLine {
  text: string;
  name: string | null;
  designation: string | null;
}

interface Props {
  /** The valid file chosen in the notice field (null = none: the button is hidden). */
  file: File | null;
  organizerId: string;
  /** Participant ids already in the form (sure matches skip them). */
  participantIds: string[];
  maxPeople: number;
  /** Whether the form already holds the user's writing (then the in-page confirmation comes first). */
  hasValues: () => boolean;
  /** Put the plan into the form: fields, sure participants, the sure chair. Never saves. */
  onApply: (plan: FillPlan) => void;
  onAddPerson: (person: FillPerson) => void;
  /** Make an officer the chair (added to the participants first when needed). */
  onSetChair: (person: FillPerson) => void;
  onGuest: (line: GuestLine, asChair: boolean) => void;
  /** v1.24 part 3: add a guest directory entry as a guest under `key` (no-op when already there). */
  onAddDirectoryGuest: (key: string, guest: FillGuest) => void;
  /** v1.24 part 3: remove the guest added under `key` (dismiss). */
  onRemoveGuest: (key: string) => void;
  /** v1.24 part 4: guests in the form (for "যোগ হয়েছে N জন"). */
  guestCount: number;
  /** v1.24 part 4: add the people chosen on a group card. */
  onAddPeople: (people: FillPerson[]) => void;
}

/** v1.24 part 3: the form key of a guest added by the notice fill for a line. */
export const noticeGuestKey = (line: number) => `notice:${line}`;

type Status = "idle" | "confirm" | "working";

/**
 * v1.21 part 3 (SPEC.md §6.12, §13.6): "নোটিশ থেকে পূরণ করুন" under the notice field — the button,
 * "নোটিশ পড়া হচ্ছে…" with Cancel, the overwrite confirmation, the summary box (announced through
 * aria-live) and the review lists for the chair and the distribution list (সম্ভাব্য মিল, মেলেনি).
 * No client time limit: the server (OCR up to a minute per page, nginx 180 s) decides.
 */
export function NoticeFill({
  file,
  organizerId,
  participantIds,
  maxPeople,
  hasValues,
  onApply,
  onAddPerson,
  onSetChair,
  onGuest,
  onAddDirectoryGuest,
  onRemoveGuest,
  guestCount,
  onAddPeople,
}: Props) {
  const t = useT();
  const f = t.noticeFill;
  const { digits } = useFormat();
  const names = useNames();
  const [status, setStatus] = useState<Status>("idle");
  const [error, setError] = useState<{ kind: FillErrorKind; raw: unknown } | null>(null);
  const [unavailable, setUnavailable] = useState(false);
  const [plan, setPlan] = useState<FillPlan | null>(null);
  const [chairDone, setChairDone] = useState<string | null>(null); // the chosen chair's name
  const [chairOpen, setChairOpen] = useState(false); // maybe / unmatched chair still to decide
  // v1.24: one state per review card (open / added / guest / dismissed); cards are never removed.
  const [review, dispatch] = useReducer(reviewReducer, {});
  const detail = useCandidateDetail();
  const [announce, setAnnounce] = useState("");
  const abortRef = useRef<AbortController | null>(null);

  // Leaving the page cancels a running request.
  useEffect(() => () => abortRef.current?.abort(), []);

  if (unavailable) return null;

  const person = (p: FillPerson) => {
    const extra = [names.maybe(p.designation), names.maybe(p.wing)].filter(Boolean).join(", ");
    return extra ? `${names.of(p)} (${extra})` : names.of(p);
  };

  function summaryText(p: FillPlan): string {
    const parts = [f.fields(digits(p.stats.fields))];
    if (p.stats.total > 0) {
      parts.push(
        f.people(
          digits(p.stats.total),
          digits(p.stats.sure),
          digits(p.stats.maybe),
          digits(p.stats.unmatched),
        ),
      );
    }
    parts.push(f.method(p.method === "AI" ? f.methodAi : f.methodOcr));
    return parts.join(" ");
  }

  async function run() {
    if (!file) return;
    setStatus("working");
    setError(null);
    setAnnounce(f.reading);
    const controller = new AbortController();
    abortRef.current = controller;
    try {
      const res = await noticeExtractApi.extract(file, controller.signal);
      const next = planFill(res, { organizerId, existingIds: participantIds, maxPeople });
      if (next.empty) {
        setError({ kind: "failed", raw: null });
        setAnnounce(f.failed);
        return;
      }
      onApply(next);
      setPlan(next);
      dispatch({ type: "reset", states: initialReview(next) });
      setChairOpen(next.chair.kind === "maybe" || next.chair.kind === "unmatched");
      setChairDone(next.chair.kind === "sure" ? names.of(next.chair.person) : null);
      setAnnounce(summaryText(next));
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") {
        setAnnounce("");
        return;
      }
      const kind = fillErrorKind(err);
      if (kind === "unavailable") {
        setUnavailable(true);
        return;
      }
      setError({ kind, raw: err });
      setAnnounce(kind === "rateLimited" ? f.rateLimited : kind === "failed" ? f.failed : "");
    } finally {
      if (abortRef.current === controller) abortRef.current = null;
      setStatus((s) => (s === "working" ? "idle" : s));
    }
  }

  function start() {
    if (hasValues()) setStatus("confirm");
    else void run();
  }

  function cancel() {
    abortRef.current?.abort();
    abortRef.current = null;
    setStatus("idle");
  }

  const reasonText = (r: NoticeUnmatchedReason | null) =>
    r === "group"
      ? f.reason.group
      : r === "ambiguous"
        ? f.reason.ambiguous
        : r === "not-found"
          ? f.reason.notFound
          : null;

  const working = status === "working";
  const OPEN: ReviewState = { kind: "open" };
  const stateOf = (key: string): ReviewState => review[key] ?? OPEN;
  const hasLines =
    !!plan &&
    plan.sure.length + plan.guestSure.length + plan.maybe.length + plan.unmatched.length > 0;
  const sureCount = plan ? plan.sure.length + plan.guestSure.length : 0;

  /** v1.24 part 3: "<name> — অতিথি হিসেবে যোগ করুন" for a guest directory entry. */
  const addDirectoryGuest = (cardKey: string, line: number, g: FillGuest) => {
    onAddDirectoryGuest(noticeGuestKey(line), g);
    dispatch({ type: "addGuest", name: g.name, key: cardKey });
  };
  const dismissGuest = (cardKey: string, line: number) => {
    onRemoveGuest(noticeGuestKey(line));
    dispatch({ type: "dismiss", key: cardKey });
  };

  return (
    <div className="mt-3 space-y-3" data-testid="notice-fill">
      {/* Always mounted so screen readers hear every change of the result. */}
      <div aria-live="polite" className="sr-only" data-testid="notice-fill-live">
        {announce}
      </div>

      {file && (
        <div className="flex flex-wrap items-center gap-3">
          <Button
            variant="secondary"
            size="sm"
            onClick={start}
            disabled={working}
            aria-busy={working || undefined}
          >
            {f.button}
          </Button>
          {working && (
            <>
              <span className="text-sm text-slate-700">{f.reading}</span>
              <Button variant="secondary" size="sm" onClick={cancel}>
                {f.cancel}
              </Button>
            </>
          )}
        </div>
      )}
      {working && <p className="text-xs text-slate-600">{f.readingHint}</p>}

      {error &&
        (error.kind === "failed" || error.kind === "rateLimited" ? (
          <div role="alert" className="text-sm text-red-700">
            <p className="font-medium">{error.kind === "failed" ? f.failed : f.rateLimited}</p>
            <RequestIdLine requestId={requestIdOf(error.raw)} />
          </div>
        ) : (
          <ErrorAlert error={error.raw} />
        ))}

      {plan && (
        <div
          className="space-y-3 rounded-lg border border-slate-200 bg-slate-50 px-4 py-3 text-sm text-slate-800"
          data-testid="notice-fill-summary"
        >
          <div>
            <p className="font-semibold">{f.summaryTitle}</p>
            <p data-testid="notice-fill-summary-text">{summaryText(plan)}</p>
            <p className="text-slate-600">{f.checkHint}</p>
          </div>
          {plan.warnings.length > 0 && (
            <ul className="list-disc space-y-1 pl-5" data-testid="notice-fill-warnings">
              {plan.warnings.map((w) => (
                <li key={w.code}>{f.warnings[w.code] ?? w.message}</li>
              ))}
            </ul>
          )}

          {plan.headCount !== null && (
            // v1.24 part 4: the head count of the notice vs. the people in the form (+ organizer).
            <p className="font-medium text-slate-800" data-testid="notice-fill-head-count">
              {f.headCount(
                digits(plan.headCount),
                digits(participantIds.length + guestCount + 1),
              )}
            </p>
          )}
          {hasLines && <ReviewInstruction />}

          {(chairDone || chairOpen) && (
            <section aria-labelledby="notice-fill-chair" data-testid="notice-fill-chair">
              <h4 id="notice-fill-chair" className="font-semibold">
                {f.chairTitle}
              </h4>
              {chairDone && (
                <p className="mt-1 rounded-lg border border-brand-200 bg-brand-50 px-4 py-2 text-brand-900">
                  {f.chairSet(chairDone)}
                </p>
              )}
              {chairOpen && plan.chair.kind === "maybe" && (
                <div className="mt-1 space-y-2">
                  <p>{f.chairMaybe(plan.chair.text)}</p>
                  <div className="space-y-2">
                    {plan.chair.candidates.map((c) => (
                      <CandidateButton
                        key={c.id}
                        name={names.of(c)}
                        detail={detail(c)}
                        action={f.chairAction}
                        aria-label={f.choose(person(c))}
                        onClick={() => {
                          onSetChair(c);
                          setChairOpen(false);
                          setChairDone(names.of(c));
                          setAnnounce(f.chairSet(names.of(c)));
                        }}
                      />
                    ))}
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {/* v1.22: a likely match may still be someone from outside → guest chair. */}
                    <Button
                      variant="guest"
                      size="sm"
                      onClick={() => {
                        if (plan.chair.kind !== "maybe") return;
                        onGuest(plan.chair, true);
                        setChairOpen(false);
                      }}
                    >
                      {f.addAsGuest}
                    </Button>
                    <Button variant="dismiss" size="sm" onClick={() => setChairOpen(false)}>
                      {f.dismiss}
                    </Button>
                  </div>
                </div>
              )}
              {chairOpen && plan.chair.kind === "unmatched" && (
                <div className="mt-1 space-y-2">
                  <p>{f.chairUnmatched(plan.chair.text)}</p>
                  {reasonText(plan.chair.reason) && (
                    <p className="text-slate-600">{reasonText(plan.chair.reason)}</p>
                  )}
                  <div className="flex flex-wrap gap-2">
                    <Button
                      variant="guest"
                      size="sm"
                      onClick={() => {
                        if (plan.chair.kind !== "unmatched") return;
                        onGuest(plan.chair, true);
                        setChairOpen(false);
                      }}
                    >
                      {f.addAsGuest}
                    </Button>
                    <Button variant="dismiss" size="sm" onClick={() => setChairOpen(false)}>
                      {f.dismiss}
                    </Button>
                  </div>
                </div>
              )}
            </section>
          )}

          {sureCount > 0 && (
            <section aria-labelledby="notice-fill-sure" data-testid="notice-fill-sure">
              <ReviewHeading
                id="notice-fill-sure"
                title={f.sureTitle}
                count={sureCount}
                tone="green"
              />
              <ul className="mt-2 space-y-2">
                {plan.sure.map((s) => {
                  const key = reviewKey("sure", s.line);
                  return (
                    <ReviewCard
                      key={key}
                      state={stateOf(key)}
                      text={s.text}
                      tag={s.signatory ? f.signatoryTag : null}
                      onUndo={() => dispatch({ type: "undo", key })}
                    >
                      {/* Only when the form was full during the fill: add it by hand. */}
                      <CandidateButton
                        name={names.of(s.person)}
                        detail={detail(s.person)}
                        action={f.addAction}
                        aria-label={f.addCandidate(person(s.person))}
                        onClick={() => {
                          onAddPerson(s.person);
                          dispatch({ type: "add", person: s.person, key });
                        }}
                      />
                      <div className="flex flex-wrap gap-2">
                        <Button
                          variant="dismiss"
                          size="sm"
                          onClick={() => dispatch({ type: "dismiss", key })}
                        >
                          {f.dismiss}
                        </Button>
                      </div>
                    </ReviewCard>
                  );
                })}
                {/* v1.24 part 3: sure guest directory matches, added automatically as guests. */}
                {plan.guestSure.map((g) => {
                  const key = reviewKey("guest", g.line);
                  return (
                    <ReviewCard
                      key={key}
                      state={stateOf(key)}
                      text={g.text}
                      onUndo={() => dispatch({ type: "undo", key })}
                      onDismiss={() => dismissGuest(key, g.line)}
                    >
                      <div className="flex flex-wrap gap-2">
                        <Button
                          variant="guest"
                          size="sm"
                          onClick={() => addDirectoryGuest(key, g.line, g.guest)}
                        >
                          {f.addGuestCandidate(g.guest.name)}
                        </Button>
                        <Button
                          variant="dismiss"
                          size="sm"
                          onClick={() => dispatch({ type: "dismiss", key })}
                        >
                          {f.dismiss}
                        </Button>
                      </div>
                    </ReviewCard>
                  );
                })}
              </ul>
            </section>
          )}

          {plan.groups.length > 0 && (
            <section aria-labelledby="notice-fill-groups" data-testid="notice-fill-groups">
              <ReviewHeading
                id="notice-fill-groups"
                title={f.groupsTitle}
                count={plan.groups.length}
                tone="grey"
              />
              <ul className="mt-2 space-y-2">
                {plan.groups.map((g) => {
                  const key = reviewKey("group", g.line);
                  return (
                    <GroupCard
                      key={key}
                      group={g}
                      state={stateOf(key)}
                      excludeIds={[organizerId, ...participantIds]}
                      onAdd={(people) => {
                        onAddPeople(people);
                        dispatch({ type: "addGroup", count: people.length, key });
                      }}
                      onDismiss={() => dispatch({ type: "dismiss", key })}
                      onUndo={() => dispatch({ type: "undo", key })}
                    />
                  );
                })}
              </ul>
            </section>
          )}

          {plan.maybe.length > 0 && (
            <section aria-labelledby="notice-fill-maybe" data-testid="notice-fill-maybe">
              <ReviewHeading
                id="notice-fill-maybe"
                title={f.maybeTitle}
                count={plan.maybe.length}
                tone="amber"
              />
              <ul className="mt-2 space-y-2">
                {plan.maybe.map((m) => {
                  const key = reviewKey("maybe", m.line);
                  return (
                    <ReviewCard
                      key={key}
                      state={stateOf(key)}
                      text={m.text}
                      tag={m.arrangement ? f.arrangementTag : null}
                      onUndo={() => dispatch({ type: "undo", key })}
                      onDismiss={() => dismissGuest(key, m.line)}
                    >
                      <div className="space-y-2">
                        {m.candidates.map((c) => (
                          <CandidateButton
                            key={c.id}
                            name={names.of(c)}
                            detail={detail(c)}
                            action={f.addAction}
                            aria-label={f.addCandidate(person(c))}
                            onClick={() => {
                              onAddPerson(c);
                              dispatch({ type: "add", person: c, key });
                            }}
                          />
                        ))}
                      </div>
                      {m.guestCandidates.length > 0 && (
                        <div className="flex flex-wrap gap-2" data-testid="guest-candidates">
                          {m.guestCandidates.map((g) => (
                            <Button
                              key={g.id}
                              variant="guest"
                              size="sm"
                              onClick={() => addDirectoryGuest(key, m.line, g)}
                            >
                              {f.addGuestCandidate(g.name)}
                            </Button>
                          ))}
                        </div>
                      )}
                      <div className="flex flex-wrap gap-2">
                        {/* v1.22: prefill the guest fields, as for "মেলেনি". */}
                        <Button
                          variant="guest"
                          size="sm"
                          onClick={() => {
                            onGuest(m, false);
                            dispatch({ type: "guest", key });
                          }}
                        >
                          {f.addAsGuest}
                        </Button>
                        <Button
                          variant="dismiss"
                          size="sm"
                          onClick={() => dispatch({ type: "dismiss", key })}
                        >
                          {f.dismiss}
                        </Button>
                      </div>
                    </ReviewCard>
                  );
                })}
              </ul>
            </section>
          )}

          {plan.unmatched.length > 0 && (
            <section aria-labelledby="notice-fill-unmatched" data-testid="notice-fill-unmatched">
              <ReviewHeading
                id="notice-fill-unmatched"
                title={f.unmatchedTitle}
                count={plan.unmatched.length}
                tone="grey"
              />
              <ul className="mt-2 space-y-2">
                {plan.unmatched.map((u) => {
                  const key = reviewKey("unmatched", u.line);
                  return (
                    <ReviewCard
                      key={key}
                      state={stateOf(key)}
                      text={u.text}
                      badge={u.reason === "group" ? reasonText(u.reason) : null}
                      onUndo={() => dispatch({ type: "undo", key })}
                    >
                      <div className="flex flex-wrap gap-2">
                        <Button
                          variant="guest"
                          size="sm"
                          onClick={() => {
                            onGuest(u, false);
                            dispatch({ type: "guest", key });
                          }}
                        >
                          {f.addAsGuest}
                        </Button>
                        <Button
                          variant="dismiss"
                          size="sm"
                          onClick={() => dispatch({ type: "dismiss", key })}
                        >
                          {f.dismiss}
                        </Button>
                      </div>
                    </ReviewCard>
                  );
                })}
              </ul>
            </section>
          )}
        </div>
      )}

      <ConfirmModal
        open={status === "confirm"}
        // The native dialog also fires "close" after "বসান" (run() already set "working"):
        // only a close of the still-open confirmation returns to idle.
        onClose={() => setStatus((s) => (s === "confirm" ? "idle" : s))}
        onConfirm={() => void run()}
        title={f.confirmTitle}
        confirmLabel={f.confirmOk}
        cancelLabel={f.cancel}
      >
        <p>{f.confirmBody}</p>
      </ConfirmModal>
    </div>
  );
}
