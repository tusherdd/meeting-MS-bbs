import { parseParticipantLine } from '../parse/notice-parser';
import {
  buildOfficerIndex,
  matchLine,
  resolveGroup,
  type NamedRef,
  type OfficerRecord,
} from './officer-matcher';

/**
 * v1.24.1 (owner decision 2026-12-02, SPEC.md §6.12): a designation is matched only as the WHOLE
 * title, never as a shorter word inside a longer one; spelling variants are still the same title;
 * a title that is no designation is looked up in the additional-charge notes. Made-up names.
 */
const ref = (id: string, nameBn: string, nameEn = id): NamedRef => ({
  id,
  nameBn,
  nameEn,
});
const WING = ref('w-comp', 'কম্পিউটার উইং', 'Computer Wing');
const T = {
  pd: ref('d-pd', 'প্রকল্প পরিচালক', 'Project Director'),
  dpd: ref('d-dpd', 'উপ-প্রকল্প পরিচালক', 'Deputy Project Director'),
  ad: ref('d-ad', 'সহকারী পরিচালক', 'Assistant Director'),
  dd: ref('d-dd', 'উপপরিচালক', 'Deputy Director'),
  jd: ref('d-jd', 'যুগ্মপরিচালক', 'Joint Director'),
  adg: ref('d-adg', 'অতিরিক্ত মহাপরিচালক', 'Additional Director General'),
  dg: ref('d-dg', 'মহাপরিচালক', 'Director General'),
  dir: ref('d-dir', 'পরিচালক', 'Director'),
  pr: ref('d-pr', 'প্রোগ্রামার', 'Programmer'),
  sp: ref('d-sp', 'সিনিয়র প্রোগ্রামার', 'Senior Programmer'),
  ap: ref('d-ap', 'সহকারী প্রোগ্রামার', 'Assistant Programmer'),
};
const one = (
  d: NamedRef,
  extra: Partial<OfficerRecord> = {},
): OfficerRecord => ({
  id: `o-${d.id}`,
  nameBn: `${d.nameBn} কর্মকর্তা`,
  nameEn: `Officer ${d.id}`,
  designation: d,
  wing: WING,
  charges: [],
  ...extra,
});

function matcher(officers: OfficerRecord[]) {
  const index = buildOfficerIndex(officers);
  return (text: string) => {
    const p = parseParticipantLine(text);
    return matchLine(
      {
        text,
        hasName: p.name !== null,
        isGroup: p.isGroup,
        designation: p.designation,
      },
      index,
    );
  };
}
const sureId = (r: ReturnType<ReturnType<typeof matcher>>) =>
  r.status === 'sure' ? r.candidate.officer.id : r.status;

describe('every compound title stays distinct (all titles are designations)', () => {
  const match = matcher(Object.values(T).map((d) => one(d)));
  it.each([
    ['প্রকল্প পরিচালক, কম্পিউটার উইং', 'o-d-pd'],
    ['উপ-প্রকল্প পরিচালক, কম্পিউটার উইং', 'o-d-dpd'],
    ['সহকারী পরিচালক, কম্পিউটার উইং', 'o-d-ad'],
    ['উপপরিচালক, কম্পিউটার উইং', 'o-d-dd'],
    ['যুগ্মপরিচালক, কম্পিউটার উইং', 'o-d-jd'],
    ['অতিরিক্ত মহাপরিচালক, কম্পিউটার উইং', 'o-d-adg'],
    ['মহাপরিচালক, কম্পিউটার উইং', 'o-d-dg'],
    ['পরিচালক, কম্পিউটার উইং', 'o-d-dir'],
    ['সিনিয়র প্রোগ্রামার, কম্পিউটার উইং', 'o-d-sp'],
    ['সহকারী প্রোগ্রামার, কম্পিউটার উইং', 'o-d-ap'],
    ['প্রোগ্রামার, কম্পিউটার উইং', 'o-d-pr'],
  ])('%s → exactly its own officer', (text, id) => {
    expect(sureId(match(text))).toBe(id);
  });
});

describe('a compound title is never matched to the shorter designation inside it', () => {
  // Only the short titles exist as designations.
  const match = matcher([one(T.dir), one(T.dg), one(T.pr)]);
  it.each([
    'প্রকল্প পরিচালক, কম্পিউটার উইং',
    'উপ-প্রকল্প পরিচালক, কম্পিউটার উইং',
    'উপ প্রকল্প পরিচালক, কম্পিউটার উইং',
    'সহকারী পরিচালক, কম্পিউটার উইং',
    'সহকারি পরিচালক, কম্পিউটার উইং',
    'উপপরিচালক, কম্পিউটার উইং',
    'উপ-পরিচালক, কম্পিউটার উইং',
    'যুগ্মপরিচালক, কম্পিউটার উইং',
    'যুগ্ম পরিচালক, কম্পিউটার উইং',
    'অতিরিক্ত মহাপরিচালক, কম্পিউটার উইং',
    'সিনিয়র প্রোগ্রামার, কম্পিউটার উইং',
    'সহকারী প্রোগ্রামার, কম্পিউটার উইং',
    'Project Director, Computer Wing',
    'Assistant Director, Computer Wing',
  ])('%s → not found', (text) => {
    expect(match(text)).toEqual({ status: 'unmatched', reason: 'not-found' });
  });

  it('the short titles themselves still match', () => {
    expect(sureId(match('পরিচালক, কম্পিউটার উইং'))).toBe('o-d-dir');
    expect(sureId(match('মহাপরিচালক, বিবিএস'))).toBe('o-d-dg');
    expect(sureId(match('প্রোগ্রামার, কম্পিউটার উইং'))).toBe('o-d-pr');
  });

  it('a prefix word in the previous comma part does not count', () => {
    expect(sureId(match('জিআইএস প্রকল্প, পরিচালক, কম্পিউটার উইং'))).toBe(
      'o-d-dir',
    );
  });

  it('a name line: no designation boost for a compound title', () => {
    const named = matcher([one(T.dir, { nameBn: 'রহিম উদ্দিন' })]);
    const compound = named('জনাব রহিম উদ্দিন, প্রকল্প পরিচালক, কম্পিউটার উইং');
    expect(
      compound.status === 'sure' && compound.candidate.designationMatch,
    ).toBe(false);
    const plain = named('জনাব রহিম উদ্দিন, পরিচালক, কম্পিউটার উইং');
    expect(plain.status === 'sure' && plain.candidate.designationMatch).toBe(
      true,
    );
  });

  it('a group of a compound title is not the short designation group', () => {
    const index = buildOfficerIndex([one(T.dir), one(T.dg)]);
    for (const text of [
      'সহকারী পরিচালক (সকল), কম্পিউটার উইং',
      'অতিরিক্ত মহাপরিচালক (সকল), বিবিএস',
    ]) {
      const p = parseParticipantLine(text);
      expect(
        resolveGroup({ text, designation: p.designation, wing: p.wing }, index),
      ).toBeNull();
    }
  });
});

describe('spelling variants are the same title', () => {
  const match = matcher(Object.values(T).map((d) => one(d)));
  it.each([
    ['উপ-পরিচালক, কম্পিউটার উইং', 'o-d-dd'],
    ['উপ পরিচালক, কম্পিউটার উইং', 'o-d-dd'],
    ['যুগ্ম-পরিচালক, কম্পিউটার উইং', 'o-d-jd'],
    ['সহকারি পরিচালক, কম্পিউটার উইং', 'o-d-ad'],
    ['সহকারি   প্রোগ্রামার, কম্পিউটার উইং', 'o-d-ap'],
    ['উপপ্রকল্প পরিচালক, কম্পিউটার উইং', 'o-d-dpd'],
    ['উপ প্রকল্প  পরিচালক, কম্পিউটার উইং', 'o-d-dpd'],
    ['অতিরিক্ত মহা-পরিচালক, কম্পিউটার উইং', 'o-d-adg'],
    ['প্রকল্প-পরিচালক, কম্পিউটার উইং', 'o-d-pd'],
  ])('%s → %s', (text, id) => {
    expect(sureId(match(text))).toBe(id);
  });
});

describe('a title that is no designation: additional-charge notes, then nothing (guest)', () => {
  const LINE =
    'প্রকল্প পরিচালক, জিআইএস ও জিওকোড প্রকল্প, কম্পিউটার উইং, বিবিএস';
  const director = one(T.dir);

  it('the note holds the title and the project → sure', () => {
    const pd = one(T.dd, {
      id: 'o-pd',
      chargeNotes: ['প্রকল্প পরিচালক, জিআইএস ও জিওকোড প্রকল্প'],
    });
    expect(sureId(matcher([director, pd])(LINE))).toBe('o-pd');
  });

  it("another project's director does not fit", () => {
    const other = one(T.dd, {
      id: 'o-scem',
      chargeNotes: ['প্রকল্প পরিচালক, এসসিইএম প্রকল্প'],
    });
    expect(matcher([director, other])(LINE)).toEqual({
      status: 'unmatched',
      reason: 'not-found',
    });
  });

  it('a note with only the title, held by two officers → possible matches', () => {
    const a = one(T.dd, { id: 'o-a', chargeNotes: ['প্রকল্প পরিচালক'] });
    const b = one(T.ad, {
      id: 'o-b',
      chargeNotes: ['প্রকল্প পরিচালক (চলতি দায়িত্ব)'],
    });
    const r = matcher([director, a, b])(LINE);
    expect(r.status).toBe('maybe');
    if (r.status === 'maybe')
      expect(r.candidates.map((c) => c.officer.id).sort()).toEqual([
        'o-a',
        'o-b',
      ]);
  });

  it('a longer title in the note ("উপ-প্রকল্প পরিচালক") is a different title', () => {
    const dpd = one(T.dd, {
      id: 'o-dpd',
      chargeNotes: ['উপ-প্রকল্প পরিচালক, জিআইএস ও জিওকোড প্রকল্প'],
    });
    expect(matcher([director, dpd])(LINE)).toEqual({
      status: 'unmatched',
      reason: 'not-found',
    });
  });

  it('a short note such as "পরিচালক (বিকল্প)" never matches a compound title', () => {
    const alt = one(T.dd, { id: 'o-alt', chargeNotes: ['পরিচালক (বিকল্প)'] });
    expect(matcher([director, alt])(LINE)).toEqual({
      status: 'unmatched',
      reason: 'not-found',
    });
  });

  it('a known designation is matched by designation, the notes are not used', () => {
    const pd = one(T.dd, { id: 'o-pd', chargeNotes: ['পরিচালক, সেন্সাস উইং'] });
    expect(sureId(matcher([director, pd])('পরিচালক, কম্পিউটার উইং'))).toBe(
      'o-d-dir',
    );
  });
});
