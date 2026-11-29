import { describe, expect, it } from "vitest";
import { yearRange } from "@/lib/time";

/** v1.22 (SPEC.md §13.20): the dashboard tab "এই বছর" = 1 Jan–31 Dec of the current year in Asia/Dhaka. */
describe("yearRange", () => {
  it("covers the whole Dhaka calendar year as [1 Jan 00:00, next 1 Jan 00:00)", () => {
    expect(yearRange(new Date("2026-11-29T06:00:00Z"))).toEqual({
      from: "2025-12-31T18:00:00.000Z",
      to: "2026-12-31T18:00:00.000Z",
    });
  });

  it("uses the Dhaka date, not UTC, at the turn of the year", () => {
    // 31 Dec 2026 19:00 UTC is already 1 Jan 2027 01:00 in Dhaka.
    expect(yearRange(new Date("2026-12-31T19:00:00Z"))).toEqual({
      from: "2026-12-31T18:00:00.000Z",
      to: "2027-12-31T18:00:00.000Z",
    });
    // 1 Jan 2026 17:59 UTC is still 1 Jan 2026 in Dhaka (23:59).
    expect(yearRange(new Date("2026-01-01T17:59:00Z")).from).toBe("2025-12-31T18:00:00.000Z");
  });
});
