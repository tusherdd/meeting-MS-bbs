import { describe, expect, it } from "vitest";
import type { FillPerson } from "@/lib/notice-fill";
import {
  initialReview,
  reviewKey,
  reviewReducer,
  reviewStep,
  type ReviewState,
} from "@/lib/notice-review";

/** v1.24 part 2 (SPEC.md §13.23): the card states of the notice-fill review. */

const person = (id: string): FillPerson => ({
  id,
  nameBn: `কর্মকর্তা ${id}`,
  nameEn: `Officer ${id}`,
  designation: { nameBn: "পরিচালক", nameEn: "Director" },
  wing: null,
  photoPath: null,
});
const open: ReviewState = { kind: "open" };
const line = (n: number) => ({ line: n, text: `line ${n}`, name: null, designation: null });

describe("reviewStep", () => {
  it("open → added / guest / dismissed", () => {
    expect(reviewStep(open, { type: "add", person: person("a") })).toEqual({
      kind: "added",
      person: person("a"),
    });
    expect(reviewStep(open, { type: "guest" })).toEqual({ kind: "guest" });
    expect(reviewStep(open, { type: "dismiss" })).toEqual({ kind: "dismissed" });
  });

  it("undo reopens only a dismissed card", () => {
    expect(reviewStep({ kind: "dismissed" }, { type: "undo" })).toEqual(open);
    const added: ReviewState = { kind: "added", person: person("a") };
    expect(reviewStep(added, { type: "undo" })).toBe(added);
    expect(reviewStep(open, { type: "undo" })).toBe(open);
  });

  it("a finished card ignores further actions (no double add)", () => {
    const guest: ReviewState = { kind: "guest" };
    expect(reviewStep(guest, { type: "add", person: person("a") })).toBe(guest);
    const dismissed: ReviewState = { kind: "dismissed" };
    expect(reviewStep(dismissed, { type: "guest" })).toBe(dismissed);
  });
});

describe("initialReview", () => {
  it("sure lines in the form start as added; the rest is open", () => {
    const states = initialReview({
      sure: [
        { line: 1, text: "a", person: person("a"), added: true },
        { line: 2, text: "b", person: person("b"), added: false },
      ],
      maybe: [{ ...line(3), candidates: [person("c")], guestCandidates: [], arrangement: false }],
      unmatched: [{ ...line(4), reason: "not-found" }],
    });
    expect(states).toEqual({
      [reviewKey("sure", 1)]: { kind: "added", person: person("a") },
      [reviewKey("sure", 2)]: open,
      [reviewKey("maybe", 3)]: open,
      [reviewKey("unmatched", 4)]: open,
    });
  });
});

describe("reviewReducer", () => {
  const start = { "maybe:1": open, "unmatched:2": open };

  it("changes only the card named by key", () => {
    const next = reviewReducer(start, { type: "dismiss", key: "unmatched:2" });
    expect(next).toEqual({ "maybe:1": open, "unmatched:2": { kind: "dismissed" } });
    expect(reviewReducer(next, { type: "undo", key: "unmatched:2" })).toEqual(start);
  });

  it("unknown keys and no-op actions keep the same object", () => {
    expect(reviewReducer(start, { type: "guest", key: "nope" })).toBe(start);
    expect(reviewReducer(start, { type: "undo", key: "maybe:1" })).toBe(start);
  });

  it("reset replaces everything (a new fill)", () => {
    const fresh = { "sure:9": open };
    expect(reviewReducer(start, { type: "reset", states: fresh })).toBe(fresh);
  });
});

describe("v1.24 part 3: guests from the guest directory", () => {
  it("sure guest lines start as guestAdded; dismiss removes, undo reopens", () => {
    const states = initialReview({
      sure: [],
      guestSure: [
        {
          line: 7,
          text: "প্রতিনিধি",
          guest: { id: "g", name: "প্রতিনিধি", designation: null, organization: null },
        },
      ],
      maybe: [],
      unmatched: [],
    });
    const key = reviewKey("guest", 7);
    expect(states[key]).toEqual({ kind: "guestAdded", name: "প্রতিনিধি" });
    const dismissed = reviewReducer(states, { type: "dismiss", key });
    expect(dismissed[key]).toEqual({ kind: "dismissed" });
    const reopened = reviewReducer(dismissed, { type: "undo", key });
    expect(reopened[key]).toEqual({ kind: "open" });
    expect(reviewReducer(reopened, { type: "addGuest", name: "প্রতিনিধি", key })[key]).toEqual({
      kind: "guestAdded",
      name: "প্রতিনিধি",
    });
  });

  it("a possible guest picked by its button → guestAdded; other actions are ignored then", () => {
    const added = reviewStep(open, { type: "addGuest", name: "ক" });
    expect(added).toEqual({ kind: "guestAdded", name: "ক" });
    expect(reviewStep(added, { type: "add", person: person("a") })).toBe(added);
    expect(reviewStep(added, { type: "undo" })).toBe(added);
  });
});

describe("v1.24 part 4: group cards", () => {
  it("start open; \"সবাইকে যোগ করুন\" → groupAdded; dismiss / undo as usual", () => {
    const states = initialReview({
      sure: [],
      maybe: [],
      unmatched: [],
      groups: [{ line: 2, text: "প্রোগ্রামার (সকল)", designation: null, wing: null, members: [] }],
    });
    const key = reviewKey("group", 2);
    expect(states[key]).toEqual(open);
    expect(reviewReducer(states, { type: "addGroup", count: 3, key })[key]).toEqual({
      kind: "groupAdded",
      count: 3,
    });
    const dismissed = reviewReducer(states, { type: "dismiss", key });
    expect(reviewReducer(dismissed, { type: "undo", key })[key]).toEqual(open);
  });
});
