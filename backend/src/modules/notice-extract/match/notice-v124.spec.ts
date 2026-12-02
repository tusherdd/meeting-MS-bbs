import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { NoticeExtraction } from '../notice-extract.types';
import {
  fixOcrDigits,
  parseNotice,
  parseParticipantLine,
} from '../parse/notice-parser';
import { buildExtractResponse } from './notice-matching';
import {
  buildOfficerIndex,
  matchLine,
  normalizeTokens,
  resolveGroup,
  type NamedRef,
  type OfficerRecord,
} from './officer-matcher';

/**
 * v1.24 part 4 (SPEC.md §6.12): matching by designation and wing (no names), group lines, the
 * signatory, arrangement lines, the copy section and the head count. The reference notice is the
 * saved OCR text of docs/samples/v1.24/notice-computer-wing.pdf (no OCR runs in tests).
 */
const FIXTURE = readFileSync(
  join(
    __dirname,
    '../../../../../docs/samples/v1.24/notice-computer-wing.ocr.txt',
  ),
  'utf8',
);
const YA = String.fromCodePoint(0x09af, 0x09bc);

const ref = (id: string, nameBn: string, nameEn = id): NamedRef => ({
  id,
  nameBn,
  nameEn,
});
const COMPUTER = ref('w-comp', 'কম্পিউটার উইং', 'Computer Wing');
const FA = ref('w-fa', 'এফএ এন্ড এমআইএস উইং', 'FA and MIS Wing');
const OTHER = ref(
  'w-nad',
  'ন্যাশনাল অ্যাকাউন্টিং উইং',
  'National Accounting Wing',
);
const D = {
  dir: ref('d-dir', 'পরিচালক', 'Director'),
  jd: ref('d-jd', 'যুগ্মপরিচালক', 'Joint Director'),
  dd: ref('d-dd', 'উপপরিচালক', 'Deputy Director'),
  sa: ref('d-sa', 'সিস্টেম এনালিস্ট', 'System Analyst'),
  sp: ref('d-sp', 'সিনিয়র প্রোগ্রামার', 'Senior Programmer'),
  pr: ref('d-pr', 'প্রোগ্রামার', 'Programmer'),
  so: ref('d-so', 'পরিসংখ্যান কর্মকর্তা', 'Statistical Officer'),
  ca: ref('d-ca', 'কার্টোগ্রাফার', 'Cartographer'),
  ap: ref('d-ap', 'সহকারী প্রোগ্রামার', 'Assistant Programmer'),
  ddo: ref(
    'd-ddo',
    `আ${YA}ন ব্য${YA}ন কর্মকর্তা`,
    'Drawing and Disbursing Officer',
  ),
};

let n = 0;
const officer = (
  designation: NamedRef,
  wing: NamedRef | null,
  nameBn = `পরীক্ষা কর্মকর্তা ${(n += 1)}`,
  charges: OfficerRecord['charges'] = [],
): OfficerRecord => ({
  id: `o-${designation.id}-${n}-${nameBn.length}`,
  nameBn,
  nameEn: `Officer ${n}`,
  designation,
  wing,
  charges,
});

const parsed = parseNotice(FIXTURE);
/** The signed name, read from the fixture (no personal name written in this test). */
const SIGNED = (parsed.signatoryText ?? '').split(', ')[0];

const OFFICERS: OfficerRecord[] = [
  officer(D.dir, COMPUTER, 'কম্পিউটার পরিচালক'),
  officer(D.dir, OTHER), // another wing's director: never the chair
  officer(D.dd, COMPUTER, 'একমাত্র উপপরিচালক'),
  officer(D.dd, OTHER),
  officer(D.sa, COMPUTER),
  officer(D.sa, COMPUTER),
  officer(D.sp, COMPUTER),
  officer(D.sp, COMPUTER),
  officer(D.pr, COMPUTER),
  officer(D.pr, COMPUTER),
  officer(D.pr, COMPUTER),
  officer(D.pr, OTHER), // other wing: not in the group
  officer(D.so, COMPUTER),
  officer(D.so, COMPUTER),
  officer(D.ca, COMPUTER),
  officer(D.ap, COMPUTER),
  // additional charge in the Computer wing counts too
  officer(D.dd, OTHER, 'অতিরিক্ত দায়িত্বে', [
    { designation: D.ap, wing: COMPUTER },
  ]),
  officer(D.ddo, FA, 'আয়ন ব্যয়ন'),
  officer(D.jd, COMPUTER, SIGNED),
];

describe('the reference notice (notice-computer-wing)', () => {
  const res = buildExtractResponse(
    {
      method: 'OCR',
      fields: parsed.fields,
      chairText: parsed.chairText,
      participants: parsed.participants,
      signatoryText: parsed.signatoryText,
      headCount: parsed.headCount,
      warnings: parsed.warnings,
    },
    OFFICERS,
  );
  const byLine = (line: number) => ({
    sure: res.participants.sure.find((s) => s.line === line),
    maybe: res.participants.maybe.find((m) => m.line === line),
    group: res.participants.groups.find((g) => g.line === line),
    unmatched: res.participants.unmatched.find((u) => u.line === line),
  });

  it('reads the বিজ্ঞপ্তি format: date, time, venue', () => {
    expect(parsed.fields).toMatchObject({
      date: '2026-11-17',
      startTime: '09:30',
    });
    expect(parsed.fields.venue).toContain('কক্ষ নং-৪০৫');
  });

  it('chair = the director of the Computer wing (no name in the notice)', () => {
    expect(res.chair).toMatchObject({
      status: 'sure',
      match: { officer: { nameBn: 'কম্পিউটার পরিচালক' } },
    });
  });

  it('line 03 উপপরিচালক → sure (exactly one in the Computer wing)', () => {
    expect(byLine(3).sure?.match.officer.nameBn).toBe('একমাত্র উপপরিচালক');
  });

  it('line 06 প্রকল্প পরিচালক is NOT the Computer director (v1.24.1: whole titles only)', () => {
    const line = byLine(6);
    expect(line.sure).toBeUndefined();
    expect(line.maybe).toBeUndefined();
    // No officer holds that title (no charge note either) → guest directory, then "add as guest".
    expect(line.unmatched).toMatchObject({ reason: 'not-found' });
    expect(JSON.stringify(line)).not.toContain('কম্পিউটার পরিচালক');
  });

  it('line 06: the officer whose additional charge is that project director → sure (v1.24.1)', () => {
    const projectDirector: OfficerRecord = {
      ...officer(D.dd, OTHER, 'প্রকল্পের দায়িত্বে'),
      chargeNotes: ['প্রকল্প পরিচালক, জিআইএস ও জিওকোড প্রকল্প'],
    };
    const r = buildExtractResponse(
      {
        method: 'OCR',
        fields: parsed.fields,
        chairText: parsed.chairText,
        participants: parsed.participants,
        signatoryText: parsed.signatoryText,
        headCount: parsed.headCount,
        warnings: parsed.warnings,
      },
      [...OFFICERS, projectDirector],
    );
    expect(
      r.participants.sure.find((x) => x.line === 6)?.match.officer.nameBn,
    ).toBe('প্রকল্পের দায়িত্বে');
    // The chair stays the wing's director.
    expect(r.chair?.match?.officer.nameBn).toBe('কম্পিউটার পরিচালক');
  });

  it('lines 01, 02, 05, 07, 08, 09 → group cards with their counts', () => {
    const counts = Object.fromEntries(
      res.participants.groups.map((g) => [g.line, g.members.length]),
    );
    expect(counts).toEqual({ 1: 2, 2: 2, 5: 3, 7: 2, 8: 1, 9: 2 });
    expect(byLine(1).group).toMatchObject({
      designationRef: { id: 'd-sa' },
      wingRef: { id: 'w-comp' },
    });
    // সহকারি (notice) = সহকারী (designation); the additional charge counts.
    expect(byLine(9).group!.members.map((m) => m.nameBn)).toContain(
      'অতিরিক্ত দায়িত্বে',
    );
  });

  it('line 10 (আয়ন ব্যয়ন কর্মকর্তা, arrangements) → a suggestion only', () => {
    const line = byLine(10);
    expect(line.sure).toBeUndefined();
    expect(line.maybe).toMatchObject({ arrangement: true });
    expect(line.maybe!.candidates.map((c) => c.officer.nameBn)).toEqual([
      'আয়ন ব্যয়ন',
    ]);
  });

  it('the অনুলিপি lines are ignored (10 distribution lines only)', () => {
    expect(parsed.participants).toHaveLength(10);
    expect(JSON.stringify(res)).not.toMatch(
      /স্টাফ অফিসার|অফিস কপি|ব্যাক্তিগত সহকারি/u,
    );
  });

  it('the signatory is matched (added as a member); the response never names an organizer', () => {
    expect(res.signatory).toMatchObject({
      status: 'sure',
      match: { officer: { designation: { id: 'd-jd' } } },
    });
    expect(res).not.toHaveProperty('organizer');
  });

  it('the head count is 40 ("8০ জনের" read by OCR)', () => {
    expect(res.headCount).toBe(40);
  });
});

describe('group line patterns', () => {
  const INDEX = buildOfficerIndex(OFFICERS);
  const group = (text: string) => {
    const p = parseParticipantLine(text);
    expect(p.isGroup).toBe(true);
    return {
      p,
      g: resolveGroup(
        { text, designation: p.designation, wing: p.wing },
        INDEX,
      ),
    };
  };

  it('"<designation> (সকল), <wing>"', () => {
    const { g } = group('প্রোগ্রামার (সকল), কম্পিউটার উইং, বিবিএস');
    expect(g!.members).toHaveLength(3);
  });

  it('"সকল <designation>" without a wing = the whole office', () => {
    const { p, g } = group('সকল প্রোগ্রামার');
    expect(p).toMatchObject({ designation: 'প্রোগ্রামার', wing: null });
    expect(g!.members).toHaveLength(4);
    expect(g!.wing).toBeNull();
  });

  it('"<designation>গণ, <wing>"', () => {
    const { p, g } = group('প্রোগ্রামারগণ, কম্পিউটার উইং');
    expect(p.designation).toBe('প্রোগ্রামার');
    expect(g!.members).toHaveLength(3);
  });

  it('"<wing>-এর সকল কর্মকর্তা" = every officer of the wing', () => {
    const { p, g } = group('কম্পিউটার উইং-এর সকল কর্মকর্তা');
    expect(p).toMatchObject({ designation: null, wing: 'কম্পিউটার উইং' });
    expect(g!.designation).toBeNull();
    expect(g!.members.length).toBeGreaterThan(10);
  });

  it('"<wing>য়ের সকল <designation>"', () => {
    const { p, g } = group(`কম্পিউটার উইং${YA}ের সকল সিস্টেম এনালিস্ট`);
    expect(p.wing).toBe('কম্পিউটার উইং');
    expect(g!.members).toHaveLength(2);
  });

  it('a group without a known designation or wing stays unmatched', () => {
    const p = parseParticipantLine('কর্মকর্তা (সকল)');
    expect(
      resolveGroup(
        { text: p.text, designation: p.designation, wing: p.wing },
        INDEX,
      ),
    ).toBeNull();
  });
});

describe('designation + wing without a name', () => {
  const INDEX = buildOfficerIndex(
    OFFICERS,
    new Map([['w-comp', ['আইসিটি উইং']]]),
  );
  const match = (text: string) => {
    const p = parseParticipantLine(text);
    return matchLine(
      {
        text,
        hasName: p.name !== null,
        isGroup: p.isGroup,
        designation: p.designation,
      },
      INDEX,
    );
  };

  it('one officer → sure; several → possible (one button each); none → unmatched', () => {
    expect(match('উপপরিচালক, কম্পিউটার উইং')).toMatchObject({ status: 'sure' });
    const several = match('প্রোগ্রামার, কম্পিউটার উইং');
    expect(several.status).toBe('maybe');
    if (several.status === 'maybe') expect(several.candidates).toHaveLength(3);
    expect(match('মেইনটেন্যান্স ইঞ্জিনিয়ার, কম্পিউটার উইং')).toEqual({
      status: 'unmatched',
      reason: 'not-found',
    });
  });

  it('a line naming another wing is searched in THAT wing', () => {
    const r = match('উপপরিচালক, ন্যাশনাল অ্যাকাউন্টিং উইং');
    expect(r.status).toBe('maybe'); // two deputy directors in that wing, none from the Computer wing
  });

  it('address tails, possessive endings, English names, aliases and digits are ignored', () => {
    for (const text of [
      'উপপরিচালক, কম্পিউটার উইং, বিবিএস, আগারগাঁও, ঢাকা',
      `উপপরিচালক, কম্পিউটার উইং${YA}ের`,
      'উপপরিচালক, কম্পিউটার উইং-এর',
      'উপপরিচালক, Computer Wing',
      'উপপরিচালক, আইসিটি উইং',
    ]) {
      expect(match(text)).toMatchObject({ status: 'sure' });
    }
    expect(normalizeTokens('কক্ষ ৪০৫')).toEqual(normalizeTokens('কক্ষ 405'));
  });

  it('spelling variants: সহকারি = সহকারী; an OCR-misread designation is found by similarity', () => {
    expect(normalizeTokens('সহকারি প্রোগ্রামার')).toEqual(
      normalizeTokens('সহকারী প্রোগ্রামার'),
    );
    expect(match('কার্টোগ্রাফর, কম্পিউটার উইং')).toMatchObject({
      status: 'sure',
    });
  });
});

describe('parser details', () => {
  it('OCR digits: "8০" → "৪০", "ob |" → "০৮।", "০৩ |" → "০৩।"', () => {
    expect(fixOcrDigits('সভায় 8০ জনের')).toBe('সভায় ৪০ জনের');
    expect(fixOcrDigits('ob | কার্টোগ্রাফার')).toBe('০৮। কার্টোগ্রাফার');
    expect(fixOcrDigits('০৩ | উপপরিচালক')).toBe('০৩। উপপরিচালক');
    expect(fixOcrDigits('8র্থ তলা')).toBe('8র্থ তলা');
  });

  it('arrangement lines are flagged; plain lines are not', () => {
    expect(
      parseParticipantLine(`আ${YA}ন ব্য${YA}ন কর্মকর্তা, এফএ এন্ড এমআইএস উইং`)
        .isArrangement,
    ).toBe(true);
    expect(parseParticipantLine('উপপরিচালক, কম্পিউটার উইং').isArrangement).toBe(
      false,
    );
  });

  it('"সদয় অবগতির জন্য অনুলিপি:" cuts the list; a head count and the signatory are read', () => {
    const text = [
      'সভার বিজ্ঞপ্তি',
      'সভার সভাপতি : পরিচালক, কম্পিউটার উইং',
      '২। অনুরোধ করা হলো। সভায় ২৫ জনের আপ্যায়নের ব্যবস্থা',
      '(মোঃ পরীক্ষা স্বাক্ষরকারী)',
      'যুগ্মপরিচালক',
      'বিতরণ:',
      '০১। উপপরিচালক, কম্পিউটার উইং।',
      'সদয় অবগতির জন্য অনুলিপি:',
      '০১। পরিচালক, কম্পিউটার উইং।',
    ].join('\n');
    const p = parseNotice(text);
    expect(p.participants.map((l) => l.text)).toEqual([
      'উপপরিচালক, কম্পিউটার উইং',
    ]);
    expect(p.headCount).toBe(25);
    expect(p.signatoryText).toBe('মোঃ পরীক্ষা স্বাক্ষরকারী, যুগ্মপরিচালক');
    expect(p.chairText).toBe('পরিচালক, কম্পিউটার উইং');
  });

  it('the copy section is never matched or suggested', () => {
    const extraction: NoticeExtraction = {
      method: 'OCR',
      ...(() => {
        const p = parseNotice(
          [
            'বিতরণ:',
            '০১। উপপরিচালক, কম্পিউটার উইং।',
            'অনুলিপি:',
            '০১। প্রোগ্রামার (সকল), কম্পিউটার উইং।',
          ].join('\n'),
        );
        return {
          fields: p.fields,
          chairText: p.chairText,
          participants: p.participants,
          signatoryText: p.signatoryText,
          headCount: p.headCount,
          warnings: [],
        };
      })(),
    };
    const res = buildExtractResponse(extraction, OFFICERS);
    expect(res.participants.groups).toEqual([]);
    expect(res.participants.sure).toHaveLength(1);
  });
});
