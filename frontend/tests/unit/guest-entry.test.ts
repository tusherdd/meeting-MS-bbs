import { describe, expect, it } from "vitest";
import {
  guestChairValue,
  guestEmailState,
  guestEntrySchema,
  guestFromMeeting,
  guestPayload,
  noticeGuestName,
  type GuestEntry,
} from "@/lib/guest-entry";

/** v1.24 part 3 (SPEC.md §6.7, §6.15): the guest rows of the meeting form. */
const entry = (over: Partial<GuestEntry> = {}): GuestEntry => ({
  key: "new:1",
  guestContactId: null,
  name: "নাম",
  designation: "",
  organization: "",
  email: "",
  emailHidden: false,
  fromDirectory: false,
  ...over,
});

describe("guestEntrySchema", () => {
  it("only the name is required; email is optional but must be valid when given", () => {
    expect(
      guestEntrySchema.safeParse({ name: "প্রতিনিধি", designation: "", organization: "", email: "" })
        .success,
    ).toBe(true);
    expect(
      guestEntrySchema.safeParse({ name: "  ", designation: "", organization: "", email: "" })
        .success,
    ).toBe(false);
    expect(
      guestEntrySchema.safeParse({ name: "ক", designation: "", organization: "", email: "x@" })
        .success,
    ).toBe(false);
    expect(
      guestEntrySchema.safeParse({ name: "ক", designation: "", organization: "", email: "a@b.org" })
        .success,
    ).toBe(true);
  });
});

describe("guestPayload / guestFromMeeting", () => {
  it("sends empty optional fields as null, the stored id and the directory link", () => {
    expect(
      guestPayload(entry({ id: "g1", guestContactId: "c1", designation: " ", email: " A@B.org " }), true),
    ).toEqual({
      id: "g1",
      guestContactId: "c1",
      name: "নাম",
      designation: null,
      organization: null,
      email: "a@b.org",
      isChair: true,
    });
  });

  it("a hidden directory address is never sent (the server keeps it)", () => {
    const g = guestFromMeeting({
      id: "g2",
      name: "ফারহানা",
      designation: null,
      organization: null,
      email: null,
      hasEmail: true,
      guestContactId: "c2",
      isChair: false,
    });
    expect(g).toMatchObject({ key: "g2", emailHidden: true, email: "" });
    expect(guestPayload(g, false).email).toBeNull();
    expect(guestChairValue(g.key)).toBe("guest:g2");
  });
});

describe("guestEmailState", () => {
  it("email, hidden, from the guest list, or none (\"email নেই\")", () => {
    expect(guestEmailState(entry({ email: "a@b.org" }))).toBe("email");
    expect(guestEmailState(entry({ emailHidden: true }))).toBe("hidden");
    expect(guestEmailState(entry({ fromDirectory: true, guestContactId: "c" }))).toBe(
      "fromDirectory",
    );
    expect(guestEmailState(entry())).toBe("none");
  });
});

describe("noticeGuestName", () => {
  it("trims only", () => {
    expect(noticeGuestName("  পরিকল্পনা কমিশনের একজন প্রতিনিধি  ")).toBe(
      "পরিকল্পনা কমিশনের একজন প্রতিনিধি",
    );
  });
});
