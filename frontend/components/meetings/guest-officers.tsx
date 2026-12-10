"use client";

import { useQuery } from "@tanstack/react-query";
import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { Button, dismissChipClass } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { guestContactsApi, queryKeys } from "@/lib/endpoints";
import {
  cleanGuestText as clean,
  guestEmailState,
  guestEntrySchema,
  MAX_GUEST_EMAIL as MAX_EMAIL,
  MAX_GUESTS,
  MAX_GUEST_TEXT as MAX_TEXT,
  newGuestKey,
  type GuestEntry,
} from "@/lib/guest-entry";
import type { GuestSuggestField, GuestSuggestion } from "@/lib/types";
import { useT } from "@/providers/locale-provider";

export type { GuestEntry } from "@/lib/guest-entry";
export { GUEST_CHAIR_PREFIX, guestChairValue } from "@/lib/guest-entry";

/**
 * v1.21 part 3: name and designation taken from a notice line ("অতিথি হিসেবে যোগ করুন"). A new `seq`
 * applies a new prefill; `asChair` offers to make the guest the chair once added. v1.24: the name is
 * the notice text exactly as written; the organization comes from the line when it names one.
 */
export interface GuestPrefill {
  seq: number;
  name: string;
  designation: string;
  organization: string;
  asChair: boolean;
}

const sameEmail = (a: string, b: string) =>
  a.trim() !== "" && a.trim().toLowerCase() === b.trim().toLowerCase();

/** Wait this long after typing before asking the guest directory. */
const SUGGEST_DELAY_MS = 250;

/**
 * The "অতিথি কর্মকর্তা" section of the meeting form (SPEC.md §6.7, v1.24 §6.15): নাম (required to add;
 * free text, shown exactly as entered), পদবি, প্রতিষ্ঠান and Email (all optional; a guest without an
 * email gets no mails), "যোগ করুন", then the list with "বাদ দিন". While typing the name, designation
 * or organization, entries of the guest directory are offered; picking one links it (the server
 * then uses its stored email — officers never see it). Lives inside the meeting <form>, so Enter
 * adds a guest instead of submitting the meeting.
 */
export function GuestOfficers({
  guests,
  onChange,
  prefill,
  onMakeChair,
}: {
  guests: GuestEntry[];
  onChange: (next: GuestEntry[]) => void;
  prefill?: GuestPrefill | null;
  /** v1.21: called with the new guest's key when "make this guest the chair" was ticked. */
  onMakeChair?: (key: string) => void;
}) {
  const t = useT();
  const m = t.meetingForm;
  const [name, setName] = useState("");
  const [designation, setDesignation] = useState("");
  const [organization, setOrganization] = useState("");
  const [email, setEmail] = useState("");
  const [emailTouched, setEmailTouched] = useState(false);
  const [pickedId, setPickedId] = useState<string | null>(null);
  const [asChair, setAsChair] = useState(false);
  const [prefilled, setPrefilled] = useState(false);
  const [offerChair, setOfferChair] = useState(false); // prefilled from the notice's chair line
  const [active, setActive] = useState<GuestSuggestField | null>(null);
  const [suggestHidden, setSuggestHidden] = useState(false);
  const emailRef = useRef<HTMLInputElement>(null);

  // A new prefill replaces the fields (state adjusted during render, React's pattern for props).
  const [seenSeq, setSeenSeq] = useState(0);
  if (prefill && prefill.seq !== seenSeq) {
    setSeenSeq(prefill.seq);
    setName(prefill.name);
    setDesignation(prefill.designation);
    setOrganization(prefill.organization);
    setEmail("");
    setEmailTouched(false);
    setPickedId(null);
    setAsChair(prefill.asChair);
    setOfferChair(prefill.asChair);
    setPrefilled(true);
    setSuggestHidden(true);
  }
  // ...and moves the focus to the email field (scrolling the guest section into view).
  const prefillSeq = prefill?.seq ?? 0;
  useEffect(() => {
    if (prefillSeq === 0) return;
    emailRef.current?.focus();
    emailRef.current?.scrollIntoView({ block: "center", behavior: "smooth" });
  }, [prefillSeq]);

  // Autocomplete: the text of the field being typed, after a short pause.
  const typed =
    active === "name"
      ? name
      : active === "designation"
        ? designation
        : active === "organization"
          ? organization
          : "";
  const [query, setQuery] = useState<{ field: GuestSuggestField; q: string } | null>(null);
  useEffect(() => {
    const q = clean(typed);
    const timer = setTimeout(
      () => setQuery(active && q.length >= 2 ? { field: active, q } : null),
      SUGGEST_DELAY_MS,
    );
    return () => clearTimeout(timer);
  }, [active, typed]);
  const suggestions = useQuery({
    queryKey: queryKeys.guestSuggest(query?.field ?? "name", query?.q ?? ""),
    queryFn: ({ signal }) => guestContactsApi.suggest(query!.q, query!.field, signal),
    enabled: !!query && !suggestHidden,
    staleTime: 30_000,
  });
  const items = !suggestHidden && query ? (suggestions.data ?? []) : [];

  function pick(s: GuestSuggestion) {
    setName(s.name);
    setDesignation(s.designation ?? "");
    setOrganization(s.organization ?? "");
    setPickedId(s.id);
    setSuggestHidden(true);
  }

  const emailValid = guestEntrySchema.shape.email.safeParse(email).success;
  const duplicate = guests.some((g) => sameEmail(g.email, email));
  const duplicateContact = !!pickedId && guests.some((g) => g.guestContactId === pickedId);
  const full = guests.length >= MAX_GUESTS;
  const canAdd =
    guestEntrySchema.safeParse({ name, designation, organization, email }).success &&
    !duplicate &&
    !duplicateContact &&
    !full;

  const emailError = duplicate
    ? m.guestEmailDuplicate
    : emailTouched && email.trim() !== "" && !emailValid
      ? m.guestEmailInvalid
      : undefined;

  function add() {
    if (!canAdd) {
      setEmailTouched(true);
      return;
    }
    const key = newGuestKey();
    onChange([
      ...guests,
      {
        key,
        guestContactId: pickedId,
        name: clean(name),
        designation: clean(designation),
        organization: clean(organization),
        email: email.trim().toLowerCase(),
        emailHidden: false,
        fromDirectory: !!pickedId,
      },
    ]);
    if (prefilled && offerChair && asChair) onMakeChair?.(key);
    setName("");
    setDesignation("");
    setOrganization("");
    setEmail("");
    setEmailTouched(false);
    setPickedId(null);
    setAsChair(false);
    setOfferChair(false);
    setPrefilled(false);
    setQuery(null);
  }

  function onKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === "Escape" && items.length > 0) {
      e.preventDefault();
      setSuggestHidden(true);
      return;
    }
    if (e.key !== "Enter") return;
    e.preventDefault(); // never submit the meeting form from here
    add();
  }

  function typing(field: GuestSuggestField, value: string) {
    if (field === "name") {
      setName(value);
      // A new name is another guest: the picked entry no longer applies.
      setPickedId(null);
    } else if (field === "designation") setDesignation(value);
    else setOrganization(value);
    setActive(field);
    setSuggestHidden(false);
  }

  function emailText(g: GuestEntry) {
    const state = guestEmailState(g);
    if (state === "email") return <span className="text-slate-600">{g.email}</span>;
    if (state === "hidden") return <span className="text-slate-600">{m.guestEmailStored}</span>;
    if (state === "fromDirectory")
      return <span className="text-slate-600">{m.guestFromDirectory}</span>;
    return (
      <span className="text-slate-600" data-testid="guest-no-email">
        {m.guestNoEmail}
      </span>
    );
  }

  return (
    <section aria-labelledby="guests-title" className="space-y-3" data-testid="guest-officers">
      <div>
        <h3 id="guests-title" className="text-sm font-semibold text-slate-800">
          {m.guestsTitle}
        </h3>
        <p className="text-xs text-slate-500">{m.guestsHint}</p>
      </div>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Input
          id="guest-name"
          label={m.guestName}
          value={name}
          maxLength={MAX_TEXT}
          autoComplete="off"
          aria-controls="guest-suggestions"
          onFocus={() => setActive("name")}
          onChange={(e) => typing("name", e.target.value)}
          onKeyDown={onKeyDown}
        />
        <Input
          id="guest-designation"
          label={m.guestDesignation}
          value={designation}
          maxLength={MAX_TEXT}
          autoComplete="off"
          aria-controls="guest-suggestions"
          onFocus={() => setActive("designation")}
          onChange={(e) => typing("designation", e.target.value)}
          onKeyDown={onKeyDown}
        />
        <Input
          id="guest-organization"
          label={m.guestOrganization}
          value={organization}
          maxLength={MAX_TEXT}
          autoComplete="off"
          aria-controls="guest-suggestions"
          onFocus={() => setActive("organization")}
          onChange={(e) => typing("organization", e.target.value)}
          onKeyDown={onKeyDown}
        />
        <Input
          id="guest-email"
          ref={emailRef}
          type="email"
          inputMode="email"
          label={m.guestEmail}
          hint={m.guestEmailHint}
          value={email}
          maxLength={MAX_EMAIL}
          autoComplete="off"
          error={emailError}
          onFocus={() => setActive(null)}
          onChange={(e) => setEmail(e.target.value)}
          onBlur={() => setEmailTouched(true)}
          onKeyDown={onKeyDown}
        />
      </div>

      {items.length > 0 && (
        <div
          id="guest-suggestions"
          className="rounded-lg border border-slate-200 bg-white p-2"
          data-testid="guest-suggestions"
        >
          <p className="px-2 pb-1 text-xs text-slate-600">{m.guestSuggestTitle}</p>
          <ul className="space-y-1">
            {items.map((s) => {
              const detail = [s.designation, s.organization].filter(Boolean).join(" · ");
              return (
                <li key={s.id}>
                  <button
                    type="button"
                    // Keep the focus in the field while the mouse picks.
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => pick(s)}
                    className="w-full cursor-pointer rounded-md px-2 py-1.5 text-left text-sm hover:bg-brand-50"
                  >
                    <span className="block font-medium text-slate-900">{s.name}</span>
                    {detail && <span className="block text-xs text-slate-600">{detail}</span>}
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      )}
      {pickedId && (
        <p className="text-xs text-slate-600" data-testid="guest-picked">
          {m.guestPicked}
        </p>
      )}

      {prefilled && (
        <div className="space-y-2" data-testid="guest-prefilled">
          <p className="text-sm text-slate-700">{t.noticeFill.guestPrefilled}</p>
          {onMakeChair && offerChair && (
            <label className="flex w-fit items-center gap-2 text-sm text-slate-800">
              <input
                type="checkbox"
                className="size-4 accent-brand-700"
                checked={asChair}
                onChange={(e) => setAsChair(e.target.checked)}
              />
              {t.noticeFill.guestAsChair}
            </label>
          )}
        </div>
      )}
      <div className="flex flex-wrap items-center gap-3">
        <Button variant="guest" size="sm" onClick={add} disabled={!canAdd}>
          {m.guestAdd}
        </Button>
        {full && <p className="text-xs text-slate-600">{m.guestsMax}</p>}
      </div>

      {guests.length > 0 && (
        <div>
          <h4 className="sr-only">{m.guestsList}</h4>
          <ul className="space-y-2" data-testid="guest-list">
            {guests.map((g) => (
              <li
                key={g.key}
                className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-slate-50 px-3 py-2 text-sm ring-1 ring-slate-200"
              >
                {/* v1.24: the name exactly as entered; the details only as given. */}
                <span className="min-w-0 break-words text-slate-800">
                  {[g.name, g.designation, g.organization].filter(Boolean).join(" — ")} —{" "}
                  {emailText(g)}
                </span>
                <button
                  type="button"
                  onClick={() => onChange(guests.filter((x) => x.key !== g.key))}
                  aria-label={m.guestRemoveLabel(g.name)}
                  className={dismissChipClass}
                >
                  {m.guestRemove}
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
