import { cleanGuestEmail, cleanGuestField, guestTextKey } from './guest-keys';

/** v1.24 part 3 (SPEC.md §6.15): the dedupe / search keys of the guest directory. */
const YA_NUKTA = String.fromCodePoint(0x09af, 0x09bc);
/** Built from the code point (bangla-source.spec.ts forbids the precomposed letter in sources). */
const YYA = String.fromCodePoint(0x09df);

describe('guestTextKey', () => {
  it('ignores case, punctuation and extra spaces', () => {
    expect(guestTextKey('  Dr. Farhana   ISLAM ')).toBe('dr farhana islam');
    expect(guestTextKey('ড. ফারহানা, ইসলাম।')).toBe(
      guestTextKey('ড ফারহানা ইসলাম'),
    );
  });

  it('uses the stored nukta form (normalizeBangla), never NFC', () => {
    const stored = `পরিকল্পনা মন্ত্রণাল${YA_NUKTA}`;
    const precomposed = `পরিকল্পনা মন্ত্রণাল${YYA}`;
    expect(guestTextKey(precomposed)).toBe(guestTextKey(stored));
    expect(guestTextKey(precomposed)).toContain(YA_NUKTA);
  });

  it('removes zero-width joiners; empty values give ""', () => {
    expect(guestTextKey('র‍যাব')).toBe('রযাব');
    expect(guestTextKey(null)).toBe('');
    expect(guestTextKey('   ')).toBe('');
  });
});

describe('cleanGuestField / cleanGuestEmail', () => {
  it('trims, collapses spaces, empty → null', () => {
    expect(cleanGuestField('  যুগ্ম   সচিব ')).toBe('যুগ্ম সচিব');
    expect(cleanGuestField('   ')).toBeNull();
    expect(cleanGuestField(undefined)).toBeNull();
  });

  it('lower-cases emails, empty → null', () => {
    expect(cleanGuestEmail(' A@B.org ')).toBe('a@b.org');
    expect(cleanGuestEmail('')).toBeNull();
    expect(cleanGuestEmail(null)).toBeNull();
  });
});
