# Testing v1.24 (request ID only for SUPER_ADMIN, notice-review buttons, guest directory, designation/wing matching, wing aliases)

Started 2026-12-02 on commit 1030fe8 (v1.24 part 4). No real Anthropic API calls, no real mails (MAIL_DRY_RUN=true).

| Part | Status |
|---|---|
| 1 Frontend (typecheck, lint incl. check-lockfile, unit) | done |
| 2 Backend unit (typecheck, lint, unit incl. notice-v124.spec) | done |
| 3 Backend e2e (migrated test DB) | done |
| 4 Real checks (request ID, guest backfill, real OCR notice flow) | done |
| 5 Builds + Playwright Chromium | done |
| 6 Playwright WebKit + release | done |

## Part 1: Frontend — done
- `npm run typecheck`: pass. `npm run lint`: pass (`check-lockfile: OK (package-lock.json)`, eslint 0 problems).
- `npm run test` (vitest): before 196 / 200 (4 failed) → after 200 / 200, 24 files.
- Fixed (CODE) `messages/bn.ts` + `en.ts` `meetings.guestsHint`: the v1.24 hint said "… ঐচ্ছিক" / "… are optional";
  SPEC.md §13.6a forbids these words in any hint (fields that are not required show nothing extra) → hint now only
  "নাম দিন (ব্যক্তির নাম অথবা বর্ণনা)। Email দিলে সভার সব তথ্য Email-এ পাবেন।" (+ English). 2 tests in
  `required-wording.test.ts`.
- Fixed (TEST) `required-fields.test.ts`: the guest row still expected designation + email required (pre-v1.24);
  SPEC.md §6.7 / §13.6 v1.24: only the name is needed, email optional but valid when given → expectations updated
  (also: empty designation / email now pass, invalid email still fails). 2 tests.
- Next: part 2 (backend unit).

## Part 2: Backend unit — done
- `npm run typecheck`: pass. `npm run lint`: pass (`check-lockfile: OK (package-lock.json)`, no auto-fixes).
- `npm run test` (jest): before 845 / 848 (3 failed) → after 849 / 849, 88 suites. `notice-v124.spec.ts` (saved OCR
  fixture `docs/samples/v1.24/notice-computer-wing.ocr.txt`): 22 / 22 on the first run.
- Fixed (TEST) `guest-matcher.spec.ts` (2 tests): the "two close names without a clear lead" line was
  "কামাল হোসেন" = exactly one stored name (1.00 + 0.10 designation vs "কামাল হোসাইন" 0.82 + 0.10 → lead 0.18 ≥ 0.08) →
  SPEC.md §6.12 rule makes it SURE, the code is right. Line changed to "কামাল হোসেইন" (0.91 vs both → no lead →
  maybe); new test keeps the exact-name case as sure.
- Fixed (TEST) `meetings.service.spec.ts`: the guest insert expectation lacked the v1.24 columns
  (`organization`, `guestContactId`, `emailFromDirectory`, SPEC.md §6.15) → added.
- Next: part 3 (backend e2e).

## Part 3: Backend e2e — done
- Test DB (`bbs_meeting_test`) migrated by `test/global-setup.ts`; latest migrations there (and in the dev DB):
  `WingAliases1795800000000`, `GuestDirectory1795700000000`, `FileSoftDelete1795600000000`.
- `npm run test:e2e` (in band): before 324 / 328 (4 failed) → after 328 / 328, 23 suites.
- Fixed (TEST) `notice-extract-v124.e2e-spec.ts` (3 tests, all failed in `beforeAll`): the seed helper's default key
  `u${i}` only advanced when the name was defaulted, so the second officer with a given name reused `u1` →
  `UQ_users_loginEmail`. Every seeded user now gets its own number.
- Fixed (TEST) `notice-extract.e2e-spec.ts` (v1.21): "করিম উদ্দিন" (the signatory) had to be absent from the whole
  response; v1.24 (SPEC.md §6.12) reports the signatory in `signatory` by design. Now: absent from `participants`,
  present as `signatory.name`.
- No app bug found.
- Next: part 4 (real checks).

## Part 4: Real checks — done
Built backend (`npm run build`, `node dist/main`), MAIL_DRY_RUN=true, `ANTHROPIC_API_KEY` empty, SCHEDULER_ENABLED=false,
E2E_TEST_HOOKS=false. Temporary users / passwords only in the e2e test DB or the throwaway copy (random password in the
session scratchpad, deleted); no existing account was changed.

### 4.1 Request ID (e2e test DB, three temporary users OFFICER / ADMIN / SUPER_ADMIN, removed afterwards)
| Caller | `GET /meetings/<unknown id>` | `GET /meetings/not-a-uuid` | `GET /auth/me` | `X-Request-Id` / body `requestId` |
|---|---|---|---|---|
| anonymous | 401 "অনুগ্রহ করে Login করুন।" | 401 (same) | – | none / none |
| OFFICER | 404 "সভাটি পাওয়া যায়নি।" | 400 "অবৈধ আইডি।" | 200 | none / none |
| ADMIN | 404 (same text) | 400 (same text) | 200 | none / none |
| SUPER_ADMIN | 404 (same text) | 400 (same text) | 200 | header on all three; body field on the two errors, equal to the header |
- Login responses (200 and a wrong-password 401) carry no id for anyone; login error text unchanged.
- Server log: one `[HTTP]` line per request (17 / 17) with its id, never `[-]`; the SUPER_ADMIN ids appear in the log;
  no password / token / body in the log (only route names). Result: as SPEC.md §9.15.

### 4.2 Guest backfill (throwaway PostgreSQL server, copy of the dev DB)
- `initdb` in a temp folder, 127.0.0.1:55440; `pg_dump` of the dev DB (read only) → `bbs_copy` (903 meetings, 47 guests);
  `migration:revert` ×2 (WingAliases, GuestDirectory) = the state before v1.24.
- Edge rows added in the copy (past meetings): names "—", "...", "()" with 3 different emails; the same name
  "জনাব করিম আহমেদ" with 2 different emails; one email on 2 meetings with different spacing / designation → 54 guests.
  Snapshot: all guest rows (old columns) + md5 of the other 17 tables.
- `migration:run` (GuestDirectory + WingAliases) → results:
  - every guest linked: 54 / 54; 8 directory entries = 8 distinct emails; no entry links two different emails;
    useCount = linked rows for every entry; lastUsedAt = latest row (to the ms); createdById = organizer of the first meeting.
  - symbol-only names: 3 separate entries (empty name key); same name + different emails: 2 entries; same email:
    1 entry (useCount 2), the older meeting keeps its own name / designation.
  - meeting guest rows (id, meeting, name, designation, email, chair, timestamps): byte-identical; new columns empty.
    The other 17 tables (meetings, notice / minutes / attachment file rows, participants, audit …) identical.
  - past meetings via the API on the copy: `GET /meetings/:id` guests equal the snapshot for all 49 meetings with guests;
    office report PDF Nov + Dec 2026: 200 `application/pdf` (the PDF reads name / designation / chair from the unchanged
    rows). No guest chair exists in the data.
  - Note (no change): the backfill copies the latest row's name as stored (my synthetic "Rahim  Uddin " kept its double
    space); real data has no such row (0), new entries go through `cleanGuestField`.
- Server + throwaway PostgreSQL stopped, temp folder (incl. the dump) deleted; dev DB unchanged (latest migration
  WingAliases, 47 guests, 2 entries).

### 4.3 Real OCR notice flow (`docs/samples/v1.24/notice-computer-wing.pdf`, tesseract.js, ~4 s)
(a) e2e test DB emptied and seeded with exactly the 19 officers of `notice-v124.spec.ts`; extraction by an officer:
all 13 expectations equal — date 2026-11-17, 09:30, venue "কক্ষ নং-৪০৫"; chair sure = Computer director; line 03 sure;
groups {1:2, 2:2, 5:3, 7:2, 8:1, 9:2} (line 9 includes the additional charge); line 10 maybe with `arrangement: true`
(1 candidate); 10 distribution lines, অনুলিপি lines absent; signatory sure (যুগ্মপরিচালক); no `organizer` field;
headCount 40. Warning only `OCR_USED`. **No difference from the fixture-based test.**
(b) dev DB (real seed data, the Playwright test officer): fields / groups / copy section / signatory / head count 40 as
expected; chair and line 03 are possible matches (2 candidates each) because the Computer wing really has 2 পরিচালক and
2 উপপরিচালক (SPEC: several → possible); line 10 unmatched (no "আয়ন ব্যয়ন কর্মকর্তা" designation in the data).
Open question for the owner (not changed): line 06 "প্রকল্প পরিচালক, জিআইএস ও জিওকোড প্রকল্প, কম্পিউটার উইং" is matched to
the wing's **পরিচালক** (sure with the spec data, possible with the real data). SPEC §6.12 ignores "পরিচালক" inside
"প্রকল্প পরিচালক" only when "প্রকল্প পরিচালক" is a known designation; the dev DB has none.
- Next: part 5 (builds + Playwright Chromium).

## Part 5: Builds + Playwright Chromium — done
- `npm run build` backend (tsc) and frontend (Next.js standalone): pass. Dev DB: no migrations pending.
- Started: built backend `node dist/main` on :4000 (dev DB, MAIL_DRY_RUN=true, E2E_TEST_HOOKS=true, `ANTHROPIC_API_KEY`
  empty, SCHEDULER_ENABLED=false) + standalone frontend on :3000 (reused by the Playwright config). Rate limits reset by
  the Playwright global setup (test hook).
- 36 specs in 6 groups, `--workers=1` (no exit 137): C1 22 passed, C2 22 passed, C3 12 passed, C4 9 passed,
  C5 12 passed / 1 skipped (`webkit-font.spec.ts`, by design), C6 (v1.24) 13 passed / 1 failed →
  before **90 passed / 1 failed / 1 skipped** → after **91 passed / 1 skipped**.
- Fixed (TEST) `v124-notice-buttons.spec.ts` "hover and focus": it read the computed `transform` for the 1 px lift;
  Tailwind v4 compiles `-translate-y-px` to the CSS `translate` property (checked in the built CSS:
  `translate: var(--tw-translate-x) var(--tw-translate-y)`), so `transform` stays "none" although the button lifts.
  Now polls `translate` for "-1px". The lift itself works (SPEC.md §13.23).
- Next: part 6 (WebKit, re-runs, tag).

## Part 6: Playwright WebKit + release — done
- WebKit, `--workers=1`, same servers and the same 6 groups: W1 21 passed / 1 skipped, W2 22, W3 12, W4 9,
  W5 12 passed / 1 skipped, W6 (v1.24) 13 passed / 1 failed → before **89 passed / 1 failed / 2 skipped** → after
  **90 passed / 2 skipped** (by design: `fonts.spec.ts` is Chromium-only, the engine-independent `webkit-font.spec.ts`
  test runs once, on Chromium).
- Fixed (TEST) `v124-notice-buttons.spec.ts` "hover and focus" (keyboard focus step): Safari's Tab key skips buttons by
  default, so Shift+Tab never reached the candidate button. Same pattern as `header.spec.ts`: the Shift+Tab step stays
  Chromium-only; WebKit presses Tab (so its focus-visible heuristic sees a keyboard user; a lone Shift does not count —
  checked: `:focus-visible` false after Shift, true after Tab) and focuses the button directly. The ring and the fill
  are still checked in both browsers.
- Re-runs after the fixes: `v124-notice-buttons.spec.ts` 4 / 4 in Chromium and WebKit, v1.24 group 14 / 14 in both;
  backend unit 849 / 849, frontend unit 200 / 200, frontend lint + typecheck green. Backend e2e (328 / 328) was green
  after its fixes in part 3 (only test files changed since).
- Both servers stopped; no browser, temporary server or throwaway PostgreSQL left running. The e2e test DB was emptied
  (it held the part 4 check users); scratchpad copies of dev data deleted.
- Tagged `v1.24`.

## Summary
- Code fix: `messages/bn.ts` + `en.ts` `meetings.guestsHint` without "ঐচ্ছিক" / "optional" (SPEC.md §13.6a).
- Test fixes: `required-fields.test.ts` (v1.24 guest rules), `guest-matcher.spec.ts` (a real tie line),
  `meetings.service.spec.ts` (v1.24 guest columns), `notice-extract-v124.e2e-spec.ts` (unique seed users),
  `notice-extract.e2e-spec.ts` (signatory field), `v124-notice-buttons.spec.ts` (`translate` property; WebKit focus).
- Real checks: request ID only for SUPER_ADMIN (header + body), same texts, id in every log line; guest backfill
  correct on a copy of the dev DB; real OCR = fixture results.
- Open question for the owner: line 06 "প্রকল্প পরিচালক, …, কম্পিউটার উইং" is matched to the wing's পরিচালক (part 4.3).

**Testing v1.24 complete.**
