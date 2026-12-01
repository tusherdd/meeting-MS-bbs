/**
 * v1.23 part 1 (SPEC.md §6.14): helpers of the "ফাইল সংরক্ষণ" settings section.
 */

/** A whole number typed with Latin or Bangla digits inside [min, max], else null. */
export function parseWhole(value: string, min: number, max: number): number | null {
  const ascii = value.trim().replace(/[০-৯]/g, (d) => String(d.charCodeAt(0) - 0x09e6));
  if (!/^\d{1,6}$/.test(ascii)) return null;
  const n = Number(ascii);
  return n >= min && n <= max ? n : null;
}
