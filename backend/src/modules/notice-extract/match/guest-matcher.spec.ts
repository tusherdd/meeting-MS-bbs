import type { NoticeExtraction } from '../notice-extract.types';
import { parseParticipantLine } from '../parse/notice-parser';
import {
  buildGuestIndex,
  matchGuestLine,
  type GuestRecord,
} from './guest-matcher';
import { buildExtractResponse } from './notice-matching';
import type { OfficerRecord } from './officer-matcher';

/**
 * v1.24 part 3 (SPEC.md §6.12, §6.15): guest directory matching, after the officers. Made-up names.
 */
const YA = 'য়';
const GUESTS: GuestRecord[] = [
  {
    id: 'g-rep',
    name: `পরিকল্পনা মন্ত্রণাল${YA}ের একজন প্রতিনিধি`,
    designation: null,
    organization: null,
  },
  {
    id: 'g-farhana',
    name: 'ড. ফারহানা ইসলাম',
    designation: 'যুগ্মসচিব',
    organization: `পরিকল্পনা মন্ত্রণাল${YA}`,
  },
  {
    id: 'g-kamal',
    name: 'কামাল হোসেন',
    designation: 'উপসচিব',
    organization: null,
  },
  {
    id: 'g-kamal2',
    name: 'কামাল হোসাইন',
    designation: 'উপসচিব',
    organization: null,
  },
];
const INDEX = buildGuestIndex(GUESTS);
const OFFICERS: OfficerRecord[] = [
  {
    id: 'o-rafiq',
    nameBn: 'মোঃ রফিকুল ইসলাম',
    nameEn: 'Rafiqul Islam',
    designation: { id: 'd-dir', nameBn: 'পরিচালক', nameEn: 'Director' },
    wing: null,
    charges: [],
  },
];

function match(text: string) {
  const p = parseParticipantLine(text);
  return matchGuestLine(
    { text, hasName: p.name !== null, isGroup: p.isGroup },
    INDEX,
  );
}

describe('matchGuestLine', () => {
  it('a description written exactly like a stored name is sure', () => {
    const r = match(`পরিকল্পনা মন্ত্রণাল${YA}ের একজন প্রতিনিধি`);
    expect(r).toMatchObject({
      status: 'sure',
      candidate: { guest: { id: 'g-rep' } },
    });
  });

  it('a person: name (honorific ignored) + designation → sure', () => {
    const r = match(`জনাব ফারহানা ইসলাম, যুগ্মসচিব, পরিকল্পনা মন্ত্রণাল${YA}`);
    expect(r).toMatchObject({
      status: 'sure',
      candidate: { guest: { id: 'g-farhana' } },
    });
  });

  it('exact name + designation ahead of a close spelling → sure', () => {
    // কামাল হোসেন 1.00 + 0.10 vs কামাল হোসাইন 0.82 + 0.10: lead 0.18 ≥ 0.08.
    expect(match('জনাব কামাল হোসেন, উপসচিব')).toMatchObject({
      status: 'sure',
      candidate: { guest: { id: 'g-kamal' } },
    });
  });

  it('two close names without a clear lead → possible (maybe), best first', () => {
    // "হোসেইন" is as close to হোসেন as to হোসাইন (both 0.91): no lead.
    const r = match('জনাব কামাল হোসেইন, উপসচিব');
    expect(r.status).toBe('maybe');
    if (r.status !== 'maybe') return;
    expect(r.candidates.map((c) => c.guest.id)).toEqual([
      'g-kamal',
      'g-kamal2',
    ]);
  });

  it('group lines and unknown names never match', () => {
    expect(match('কর্মকর্তা (সকল), বিবিএস').status).toBe('none');
    expect(match('জনাব সম্পূর্ণ অচেনা ব্যক্তি, উপসচিব').status).toBe('none');
    expect(
      matchGuestLine(
        { text: 'x', hasName: false, isGroup: false },
        buildGuestIndex([]),
      ),
    ).toEqual({
      status: 'none',
    });
  });
});

describe('buildExtractResponse with the guest directory (officers first)', () => {
  const extraction = (lines: string[]): NoticeExtraction => ({
    method: 'OCR',
    fields: {
      title: 'সভা',
      date: null,
      startTime: null,
      endTime: null,
      venue: null,
      agenda: null,
    },
    chairText: null,
    signatoryText: null,
    headCount: null,
    participants: lines.map((l) => parseParticipantLine(l)),
    warnings: [],
  });

  it('sure officer stays an officer; sure guest → guestSure; possible guest → maybe.guestCandidates', () => {
    const res = buildExtractResponse(
      extraction([
        'জনাব মোঃ রফিকুল ইসলাম, পরিচালক',
        `পরিকল্পনা মন্ত্রণাল${YA}ের একজন প্রতিনিধি`,
        'জনাব কামাল হোসেইন, উপসচিব',
        'জনাব অচেনা মানুষ, উপসচিব',
      ]),
      OFFICERS,
      GUESTS,
    );
    expect(res.participants.sure.map((s) => s.match.officer.id)).toEqual([
      'o-rafiq',
    ]);
    expect(
      res.participants.guestSure.map((g) => [g.line, g.match.guest.id]),
    ).toEqual([[2, 'g-rep']]);
    expect(res.participants.maybe).toHaveLength(1);
    expect(res.participants.maybe[0]).toMatchObject({
      line: 3,
      candidates: [],
    });
    expect(
      res.participants.maybe[0].guestCandidates.map((c) => c.guest.id),
    ).toEqual(['g-kamal', 'g-kamal2']);
    expect(res.participants.unmatched.map((u) => u.line)).toEqual([4]);
  });

  it('never sends email or phone of a guest', () => {
    const withContact = GUESTS.map((g) => ({
      ...g,
      email: 'x@y.org',
      phone: '01700000000',
    }));
    const res = buildExtractResponse(
      extraction([`পরিকল্পনা মন্ত্রণাল${YA}ের একজন প্রতিনিধি`]),
      [],
      withContact,
    );
    expect(JSON.stringify(res)).not.toMatch(/x@y\.org|01700000000/);
    expect(
      Object.keys(res.participants.guestSure[0].match.guest).sort(),
    ).toEqual(['designation', 'id', 'name', 'organization']);
  });

  it('the same guest on two lines is kept once with a warning', () => {
    const line = `পরিকল্পনা মন্ত্রণাল${YA}ের একজন প্রতিনিধি`;
    const res = buildExtractResponse(extraction([line, line]), [], GUESTS);
    expect(res.participants.guestSure).toHaveLength(1);
    expect(res.warnings.map((w) => w.code)).toContain('DUPLICATE_GUEST');
  });

  it('without a directory the officer result is unchanged (maybe lines get guestCandidates: [])', () => {
    const res = buildExtractResponse(
      extraction(['জনাব রফিকুল ইসলাম, পরিচালক']),
      OFFICERS,
    );
    expect(res.participants.guestSure).toEqual([]);
  });
});
