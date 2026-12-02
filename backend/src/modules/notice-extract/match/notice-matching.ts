import type {
  ExtractedChairDto,
  ExtractedParticipantsDto,
  GuestCandidateDto,
  MatchCandidateDto,
  NoticeExtractResponseDto,
} from '../dto/notice-extract.dto';
import type { ExtractWarning, NoticeExtraction } from '../notice-extract.types';
import { parseParticipantLine } from '../parse/notice-parser';
import { warning } from '../parse/notice-warnings';
import {
  buildGuestIndex,
  matchGuestLine,
  type GuestCandidate,
  type GuestIndex,
  type GuestRecord,
} from './guest-matcher';
import {
  buildOfficerIndex,
  matchLine,
  resolveGroup,
  type MatchCandidate,
  type OfficerIndex,
  type OfficerRecord,
} from './officer-matcher';

/**
 * Extraction + officer list (+ v1.24: the guest directory) → the API response (v1.21, SPEC.md
 * §6.12). Pure. Officers FIRST: a line without a sure officer is then matched with the guest
 * directory — sure → `guestSure`, possible → `maybe[].guestCandidates`. An officer or a guest matched
 * "sure" on two lines is kept once (first line) with a warning.
 */

function guestCandidateDto(c: GuestCandidate): GuestCandidateDto {
  const g = c.guest;
  // Only these four fields: never an email or a phone (SPEC.md §6.15).
  return {
    guest: {
      id: g.id,
      name: g.name,
      designation: g.designation,
      organization: g.organization,
    },
    score: c.score,
  };
}

function officerDto(o: OfficerRecord) {
  return {
    id: o.id,
    nameBn: o.nameBn,
    nameEn: o.nameEn,
    designation: o.designation,
    wing: o.wing,
  };
}

function candidateDto(c: MatchCandidate): MatchCandidateDto {
  return {
    officer: officerDto(c.officer),
    score: c.score,
    designationMatch: c.designationMatch,
    wingMatch: c.wingMatch,
  };
}

/**
 * The chair (v1.24: "সভার সভাপতি: পরিচালক, কম্পিউটার উইং" without a name → by designation + wing) and
 * the signatory use the same matching.
 */
function matchChair(
  text: string | null,
  index: OfficerIndex,
): ExtractedChairDto | null {
  if (!text) return null;
  const parsed = parseParticipantLine(text);
  const result = matchLine(
    {
      text,
      hasName: parsed.name !== null,
      isGroup: parsed.isGroup,
      designation: parsed.designation,
    },
    index,
  );
  const base = {
    text,
    name: parsed.name,
    designation: parsed.designation,
    match: null,
    candidates: [],
    reason: null,
  };
  if (result.status === 'sure')
    return { ...base, status: 'sure', match: candidateDto(result.candidate) };
  if (result.status === 'maybe')
    return {
      ...base,
      status: 'maybe',
      candidates: result.candidates.map(candidateDto),
    };
  return { ...base, status: 'unmatched', reason: result.reason };
}

function matchParticipants(
  extraction: NoticeExtraction,
  index: OfficerIndex,
  guests: GuestIndex,
  warnings: ExtractWarning[],
): ExtractedParticipantsDto {
  const out: ExtractedParticipantsDto = {
    sure: [],
    maybe: [],
    unmatched: [],
    guestSure: [],
    groups: [],
  };
  const seen = new Set<string>();
  const seenGuests = new Set<string>();
  extraction.participants.forEach((p, i) => {
    const base = {
      line: i + 1,
      text: p.text,
      name: p.name,
      designation: p.designation,
      wing: p.wing,
    };
    // v1.24: a group line lists its members (never added automatically).
    if (p.isGroup) {
      const group = resolveGroup(
        { text: p.text, designation: p.designation, wing: p.wing },
        index,
      );
      if (group) {
        out.groups.push({
          ...base,
          designationRef: group.designation,
          wingRef: group.wing,
          members: group.members.map((o) => officerDto(o)),
        });
        return;
      }
    }
    let result = matchLine(
      {
        text: p.text,
        hasName: p.name !== null,
        isGroup: p.isGroup,
        designation: p.designation,
      },
      index,
    );
    // v1.24: a line sent only for arrangements is a suggestion, never added automatically.
    if (p.isArrangement && result.status === 'sure')
      result = { status: 'maybe', candidates: [result.candidate] };
    if (result.status === 'sure') {
      const id = result.candidate.officer.id;
      if (seen.has(id)) {
        if (!warnings.some((w) => w.code === 'DUPLICATE_OFFICER'))
          warnings.push(warning('DUPLICATE_OFFICER'));
        return;
      }
      seen.add(id);
      out.sure.push({ ...base, match: candidateDto(result.candidate) });
      return;
    }
    // v1.24: officers first, then the guest directory.
    const guest = matchGuestLine(
      { text: p.text, hasName: p.name !== null, isGroup: p.isGroup },
      guests,
    );
    const guestCandidates =
      guest.status === 'sure'
        ? [guestCandidateDto(guest.candidate)]
        : guest.status === 'maybe'
          ? guest.candidates.map(guestCandidateDto)
          : [];
    if (result.status === 'maybe') {
      out.maybe.push({
        ...base,
        candidates: result.candidates.map(candidateDto),
        guestCandidates,
        arrangement: p.isArrangement,
      });
    } else if (guest.status === 'sure') {
      const id = guest.candidate.guest.id;
      if (seenGuests.has(id)) {
        if (!warnings.some((w) => w.code === 'DUPLICATE_GUEST'))
          warnings.push(warning('DUPLICATE_GUEST'));
        return;
      }
      seenGuests.add(id);
      out.guestSure.push({
        ...base,
        match: guestCandidateDto(guest.candidate),
      });
    } else if (guest.status === 'maybe') {
      out.maybe.push({
        ...base,
        candidates: [],
        guestCandidates,
        arrangement: p.isArrangement,
      });
    } else {
      out.unmatched.push({ ...base, reason: result.reason });
    }
  });
  return out;
}

export function buildExtractResponse(
  extraction: NoticeExtraction,
  officers: ReadonlyArray<OfficerRecord>,
  guests: ReadonlyArray<GuestRecord> = [],
  wingAliases: ReadonlyMap<string, readonly string[]> = new Map(),
): NoticeExtractResponseDto {
  const index = buildOfficerIndex(officers, wingAliases);
  const guestIndex = buildGuestIndex(guests);
  // One warning per code, in the order they were raised.
  const warnings: ExtractWarning[] = [];
  for (const w of extraction.warnings)
    if (!warnings.some((x) => x.code === w.code)) warnings.push(w);
  const chair = matchChair(extraction.chairText, index);
  const participants = matchParticipants(
    extraction,
    index,
    guestIndex,
    warnings,
  );
  return {
    method: extraction.method,
    fields: extraction.fields,
    chair,
    // v1.24: the signatory joins as a member when matched; the organizer never changes.
    signatory: matchChair(extraction.signatoryText ?? null, index),
    headCount: extraction.headCount ?? null,
    participants,
    warnings,
  };
}
