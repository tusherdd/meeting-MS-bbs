import { describe, expect, it } from "vitest";
import { parseWhole } from "@/lib/storage";

/** v1.23 part 1 (SPEC.md §6.14): the number fields of the "ফাইল সংরক্ষণ" settings section. */
describe("parseWhole", () => {
  it("accepts whole numbers in range, with Latin or Bangla digits", () => {
    expect(parseWhole("100", 1, 10000)).toBe(100);
    expect(parseWhole(" ৮০ ", 1, 100)).toBe(80);
    expect(parseWhole("১০০০০", 1, 10000)).toBe(10000);
  });

  it("refuses empty, decimal, negative and out-of-range values", () => {
    expect(parseWhole("", 1, 100)).toBeNull();
    expect(parseWhole("1.5", 1, 100)).toBeNull();
    expect(parseWhole("-3", 1, 100)).toBeNull();
    expect(parseWhole("0", 1, 100)).toBeNull();
    expect(parseWhole("101", 1, 100)).toBeNull();
    expect(parseWhole("abc", 1, 100)).toBeNull();
  });
});
