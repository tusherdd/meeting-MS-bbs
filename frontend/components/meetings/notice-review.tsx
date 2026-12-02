"use client";

import clsx from "clsx";
import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { ClampedText } from "@/components/ui/clamped-text";
import type { FillPerson } from "@/lib/notice-fill";
import type { ReviewState } from "@/lib/notice-review";
import { useFormat, useNames, useT } from "@/providers/locale-provider";

/**
 * v1.24 part 2 (SPEC.md §13.23): building blocks of the notice-fill review — the instruction line,
 * section headings with a coloured count chip and the card that shows its result after an action.
 */

export function ReviewInstruction() {
  const f = useT().noticeFill;
  return (
    <p
      className="rounded-lg border border-slate-200 bg-white px-4 py-2.5 text-slate-700"
      data-testid="notice-fill-instruction"
    >
      {f.instruction.map((part, i) =>
        i % 2 === 1 ? (
          <strong key={i} className="font-semibold text-slate-900">
            {part}
          </strong>
        ) : (
          <span key={i}>{part}</span>
        ),
      )}
    </p>
  );
}

const CHIP: Record<"green" | "amber" | "grey", string> = {
  green: "bg-brand-100 text-brand-900",
  amber: "bg-maybe-chip text-maybe-chip-text",
  grey: "bg-slate-100 text-slate-800",
};

export function ReviewHeading({
  id,
  title,
  count,
  tone,
}: {
  id: string;
  title: string;
  count: number;
  tone: keyof typeof CHIP;
}) {
  const { digits } = useFormat();
  return (
    <h4 id={id} className="flex items-center gap-2 font-semibold">
      <span>{title}</span>
      <span
        className={clsx("rounded-full px-2.5 text-xs font-semibold", CHIP[tone])}
        data-count-chip={tone}
      >
        {digits(count)}
      </span>
    </h4>
  );
}

/** "designation · wing" of a candidate, in the UI language. */
export function useCandidateDetail() {
  const names = useNames();
  return (p: FillPerson) =>
    [names.maybe(p.designation), names.maybe(p.wing)].filter(Boolean).join(" · ");
}

/** v1.24 part 3: the purple "অতিথি" / "Guest" tag. */
export function GuestTag() {
  const f = useT().noticeFill;
  return (
    <span
      className="rounded-full bg-guest-tag px-2 text-xs font-semibold text-guest-tag-text"
      data-guest-tag
    >
      {f.guestTag}
    </span>
  );
}

export function ReviewCard({
  state,
  text,
  badge,
  onUndo,
  onDismiss,
  tag,
  children,
}: {
  state: ReviewState;
  /** The line as written in the notice. */
  text: string;
  /** A short note next to "নোটিশে লেখা:" (e.g. "a group, not one officer"). */
  badge?: string | null;
  onUndo: () => void;
  /** v1.24 part 3: "বাদ দিন" on a guest added from the guest directory. */
  onDismiss?: () => void;
  /** v1.24 part 4: a small label ("স্বাক্ষরকারী", "শুধু ব্যবস্থার জন্য", a group's name and count). */
  tag?: string | null;
  /** The actions of an open card. */
  children?: ReactNode;
}) {
  const t = useT();
  const f = t.noticeFill;
  const names = useNames();
  const { digits } = useFormat();

  const tagBadge = tag ? (
    <span
      className="rounded-full bg-slate-100 px-2 text-xs font-semibold text-slate-800"
      data-review-tag
    >
      {tag}
    </span>
  ) : null;

  if (state.kind === "groupAdded") {
    return (
      <li
        className="flex flex-wrap items-center gap-2 rounded-lg border border-brand-200 bg-brand-50 px-4 py-2.5 text-brand-900"
        data-review-state="groupAdded"
      >
        <span>
          <span aria-hidden="true" data-v124-glyph>
            {"\u2713"}
          </span>{" "}
          {f.groupAdded(digits(state.count))}
        </span>
        {tagBadge}
      </li>
    );
  }

  if (state.kind === "guestAdded") {
    return (
      <li
        className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-brand-200 bg-brand-50 px-4 py-2.5 text-brand-900"
        data-review-state="guestAdded"
      >
        <span className="flex flex-wrap items-center gap-2">
          <span>
            <span aria-hidden="true" data-v124-glyph>
              {"\u2713"}
            </span>{" "}
            {f.addedPrefix} <strong className="font-bold">{state.name}</strong>
          </span>
          <GuestTag />
        </span>
        {onDismiss && (
          <Button variant="dismiss" size="sm" onClick={onDismiss}>
            {f.dismiss}
          </Button>
        )}
      </li>
    );
  }

  if (state.kind === "added") {
    const designation = names.maybe(state.person.designation);
    return (
      <li
        className="rounded-lg border border-brand-200 bg-brand-50 px-4 py-2.5 text-brand-900"
        data-review-state="added"
      >
        <span aria-hidden="true" data-v124-glyph>
          {"✓"}
        </span>{" "}
        {f.addedPrefix} <strong className="font-bold">{names.of(state.person)}</strong>
        {designation && `, ${designation}`} {tagBadge}
      </li>
    );
  }
  if (state.kind === "guest") {
    return (
      <li
        className="rounded-lg border border-brand-200 bg-brand-50 px-4 py-2.5 text-brand-900"
        data-review-state="guest"
      >
        <span aria-hidden="true" data-v124-glyph>
          {"✓"}
        </span>{" "}
        {f.addedAsGuest}
        <span className="block text-sm break-words text-slate-700">{text}</span>
      </li>
    );
  }
  if (state.kind === "dismissed") {
    return (
      <li
        className="flex flex-wrap items-center gap-x-2 rounded-lg border border-slate-200 bg-slate-50 px-4 py-1.5 text-sm text-slate-600"
        data-review-state="dismissed"
      >
        <span className="min-w-0 flex-1 truncate" title={text}>
          {text}
        </span>
        <span>
          {f.dismissed} ·{" "}
          <button
            type="button"
            onClick={onUndo}
            className="cursor-pointer rounded font-medium text-brand-800 underline-offset-2 hover:underline"
          >
            {f.undo}
          </button>
        </span>
      </li>
    );
  }
  return (
    <li
      className="space-y-2 rounded-lg border border-slate-200 bg-white px-4 py-3"
      data-review-state="open"
    >
      <p className="flex flex-wrap items-center gap-2 text-sm text-slate-600">
        <span>{f.inNotice}</span>
        {tagBadge}
        {badge && (
          <span className="rounded-full bg-slate-100 px-2 text-xs font-medium text-slate-800">
            {badge}
          </span>
        )}
      </p>
      <ClampedText text={text} />
      {children}
    </li>
  );
}
