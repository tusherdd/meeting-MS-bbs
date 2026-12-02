/**
 * v1.24 part 2 (SPEC.md §13.23): the state of each card in the notice-fill review ("নিশ্চিত মিল",
 * "সম্ভাব্য মিল", "মেলেনি"). Pure, so the card states are unit-tested (tests/unit/notice-review.test.ts).
 * A card is never removed after an action: it shows its result instead.
 */
import type { FillPerson, FillPlan } from "./notice-fill";

export type ReviewState =
  | { kind: "open" }
  /** "✓ যোগ হয়েছে — <name>" */
  | { kind: "added"; person: FillPerson }
  /** "অতিথি হিসেবে যোগ হয়েছে" */
  | { kind: "guest" }
  /**
   * v1.24 part 3: a guest directory entry added as a guest ("✓ যোগ হয়েছে — <name>" with the purple
   * "অতিথি" tag): automatically for a sure match, or by its button on a possible one. Dismissable.
   */
  | { kind: "guestAdded"; name: string }
  /** collapsed: "বাদ দেওয়া হয়েছে · ফেরত আনুন" */
  | { kind: "dismissed" };

export type ReviewAction =
  | { type: "add"; person: FillPerson }
  | { type: "guest" }
  | { type: "addGuest"; name: string }
  | { type: "dismiss" }
  | { type: "undo" };

export type ReviewSection = "sure" | "guest" | "maybe" | "unmatched";
export const reviewKey = (section: ReviewSection, line: number) => `${section}:${line}`;

/**
 * Actions apply only to an open card; "ফেরত আনুন" only reopens a dismissed one. v1.24 part 3: a
 * guest added from the directory can still be dismissed (it is removed from the guests again).
 */
export function reviewStep(state: ReviewState, action: ReviewAction): ReviewState {
  if (action.type === "undo") return state.kind === "dismissed" ? { kind: "open" } : state;
  if (action.type === "dismiss" && state.kind === "guestAdded") return { kind: "dismissed" };
  if (state.kind !== "open") return state;
  if (action.type === "add") return { kind: "added", person: action.person };
  if (action.type === "guest") return { kind: "guest" };
  if (action.type === "addGuest") return { kind: "guestAdded", name: action.name };
  return { kind: "dismissed" };
}

/** Start states: sure lines already in the form are "added"; everything else is open. */
export function initialReview(
  plan: Pick<FillPlan, "sure" | "maybe" | "unmatched"> & Partial<Pick<FillPlan, "guestSure">>,
) {
  const states: Record<string, ReviewState> = {};
  for (const s of plan.sure) {
    states[reviewKey("sure", s.line)] = s.added
      ? { kind: "added", person: s.person }
      : { kind: "open" };
  }
  // v1.24 part 3: sure guest matches are added automatically.
  for (const g of plan.guestSure ?? [])
    states[reviewKey("guest", g.line)] = { kind: "guestAdded", name: g.guest.name };
  for (const m of plan.maybe) states[reviewKey("maybe", m.line)] = { kind: "open" };
  for (const u of plan.unmatched) states[reviewKey("unmatched", u.line)] = { kind: "open" };
  return states;
}

export function reviewReducer(
  states: Record<string, ReviewState>,
  action: ReviewAction & { key: string } | { type: "reset"; states: Record<string, ReviewState> },
): Record<string, ReviewState> {
  if (action.type === "reset") return action.states;
  const current = states[action.key];
  if (!current) return states;
  const next = reviewStep(current, action);
  return next === current ? states : { ...states, [action.key]: next };
}
