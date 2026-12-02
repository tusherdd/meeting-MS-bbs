import { expect, test, type Page } from "@playwright/test";
import { bn } from "../messages/bn";
import {
  apiAsPage,
  cancelMeetingAs,
  dhakaDate,
  dhakaIso,
  fillMeetingTime,
  pageAs,
  uniqueTitle,
  type MeetingDetail,
} from "./support/helpers";

/**
 * v1.24 part 3 (SPEC.md §6.7, §6.15): guest officers without an email, the guest directory
 * autocomplete (no email / phone for officers) and the admin page "অতিথি তালিকা". Day 64–66 ahead.
 */
test.describe.configure({ mode: "serial" });

const stamp = Date.now().toString(36);
const GUEST_NAME = `অতিথি তালিকা পরীক্ষা ${stamp}`;
const GUEST_EMAIL = `guest-${stamp}@guest-e2e.example.org`;
const created: string[] = [];
let dd1: Page;

test.beforeAll(async ({ browser }) => {
  dd1 = await pageAs(browser, "dd1");
  // A meeting with a full guest fills the directory (name, designation, organization, email).
  const m = await apiAsPage<MeetingDetail>(dd1, "POST", "/meetings", {
    title: uniqueTitle("অতিথি তালিকা"),
    startAt: dhakaIso(dhakaDate(64), "10:00"),
    endAt: dhakaIso(dhakaDate(64), "11:00"),
    room: "কক্ষ ৫০১",
    guests: [
      {
        name: GUEST_NAME,
        designation: "যুগ্মসচিব",
        organization: "পরিকল্পনা কমিশন",
        email: GUEST_EMAIL,
      },
    ],
  });
  created.push(m.id);
});

test.afterAll(async () => {
  for (const id of created) await cancelMeetingAs(dd1, id);
  await dd1?.context().close();
});

const section = (page: Page) => page.getByTestId("guest-officers");
const addButton = (page: Page) =>
  section(page).getByRole("button", { name: bn.meetingForm.guestAdd });

test("a guest with only a name: email optional with its hint, \"email নেই\" in the list and on the page", async () => {
  await dd1.goto("/meetings/new");
  await dd1.getByLabel(bn.meetingForm.title).fill(uniqueTitle("ইমেইল ছাড়া অতিথি"));
  await fillMeetingTime(dd1, dhakaDate(65), "10:00", "11:00");
  await dd1.getByLabel(bn.meetingForm.room, { exact: true }).fill("সম্মেলন কক্ষ");

  const email = section(dd1).getByLabel(bn.meetingForm.guestEmail, { exact: true });
  await expect(email).not.toHaveAttribute("aria-required", "true");
  await expect(section(dd1)).toContainText(bn.meetingForm.guestEmailHint);
  await expect(section(dd1).locator("[data-required-mark]")).toHaveCount(0);

  const description = "পরিকল্পনা কমিশনের একজন প্রতিনিধি";
  await section(dd1).getByLabel(bn.meetingForm.guestName, { exact: true }).fill(description);
  await expect(addButton(dd1)).toBeEnabled();
  await addButton(dd1).click();
  const list = dd1.getByTestId("guest-list");
  await expect(list).toContainText(description);
  await expect(list.getByTestId("guest-no-email")).toHaveText(bn.meetingForm.guestNoEmail);

  await dd1.getByRole("button", { name: bn.meetingForm.create }).click();
  await expect(dd1).toHaveURL(/\/meetings\/[0-9a-f-]{36}$/);
  created.push(dd1.url().split("/").pop()!);
  const guests = dd1.getByTestId("meeting-guests");
  // Shown by the name exactly as entered, with the muted "email নেই".
  await expect(guests).toContainText(description);
  await expect(guests.getByTestId("guest-no-email")).toHaveText(bn.meetingDetail.guestNoEmail);
});

test("autocomplete offers directory entries without email or phone; picking links the entry", async () => {
  await dd1.goto("/meetings/new");
  const suggest = dd1.waitForResponse((r) => r.url().includes("/api/v1/guest-contacts/suggest"));
  await section(dd1)
    .getByLabel(bn.meetingForm.guestName, { exact: true })
    .fill(`তালিকা পরীক্ষা ${stamp}`);
  const response = await suggest;
  expect(await response.text()).not.toContain(GUEST_EMAIL);
  const box = dd1.getByTestId("guest-suggestions");
  await expect(box).toContainText(bn.meetingForm.guestSuggestTitle);
  await expect(box).toContainText(GUEST_NAME);
  await expect(box).toContainText("যুগ্মসচিব · পরিকল্পনা কমিশন");
  await expect(box).not.toContainText(GUEST_EMAIL);

  await box.getByRole("button", { name: new RegExp(GUEST_NAME) }).click();
  await expect(section(dd1).getByLabel(bn.meetingForm.guestName, { exact: true })).toHaveValue(
    GUEST_NAME,
  );
  await expect(
    section(dd1).getByLabel(bn.meetingForm.guestDesignation, { exact: true }),
  ).toHaveValue("যুগ্মসচিব");
  await expect(
    section(dd1).getByLabel(bn.meetingForm.guestOrganization, { exact: true }),
  ).toHaveValue("পরিকল্পনা কমিশন");
  await expect(dd1.getByTestId("guest-picked")).toBeVisible();
  await addButton(dd1).click();
  await expect(dd1.getByTestId("guest-list")).toContainText(bn.meetingForm.guestFromDirectory);

  // Typing in the designation field searches that field too.
  await section(dd1).getByLabel(bn.meetingForm.guestDesignation, { exact: true }).fill("যুগ্মস");
  await expect(dd1.getByTestId("guest-suggestions")).toBeVisible();
  // Escape closes the list.
  await section(dd1).getByLabel(bn.meetingForm.guestDesignation, { exact: true }).press("Escape");
  await expect(dd1.getByTestId("guest-suggestions")).toHaveCount(0);
});

test("a saved guest from the directory: the stored address is hidden from the organizer", async () => {
  const suggestions = await apiAsPage<Array<{ id: string; name: string }>>(
    dd1,
    "GET",
    `/guest-contacts/suggest?q=${encodeURIComponent(GUEST_NAME)}`,
  );
  const entry = suggestions.find((s) => s.name === GUEST_NAME)!;
  const m = await apiAsPage<MeetingDetail>(dd1, "POST", "/meetings", {
    title: uniqueTitle("তালিকার অতিথি"),
    startAt: dhakaIso(dhakaDate(66), "10:00"),
    endAt: dhakaIso(dhakaDate(66), "11:00"),
    room: "কক্ষ ৫০১",
    guests: [{ name: GUEST_NAME, guestContactId: entry.id }],
  });
  created.push(m.id);
  expect(m.guests[0]).toMatchObject({ email: null, hasEmail: true });
  await dd1.goto(`/meetings/${m.id}`);
  await expect(dd1.getByTestId("meeting-guests")).not.toContainText(GUEST_EMAIL);
  await expect(dd1.getByTestId("meeting-guests").getByTestId("guest-no-email")).toHaveCount(0);
});

test("admin page: search shows email, edit, merge two entries, delete", async ({ browser }) => {
  const admin = await pageAs(browser, "admin");
  try {
    // Two entries to merge: the same person written two ways without an email.
    for (const [day, name] of [
      [64, `মার্জ পরীক্ষা ${stamp}`],
      [65, `মার্জ  পরীক্ষা ${stamp} (২)`],
    ] as const) {
      const m = await apiAsPage<MeetingDetail>(dd1, "POST", "/meetings", {
        title: uniqueTitle("মার্জ"),
        startAt: dhakaIso(dhakaDate(day), "14:00"),
        endAt: dhakaIso(dhakaDate(day), "15:00"),
        room: "কক্ষ ৫০১",
        guests: [{ name }],
      });
      created.push(m.id);
    }

    await admin.goto("/admin/guests");
    await expect(admin.getByRole("heading", { name: bn.admin.guests.title })).toBeVisible();
    await admin.getByLabel(bn.admin.guests.search).fill(GUEST_NAME);
    const table = admin.getByTestId("guests-table");
    const row = table.getByRole("row").filter({ hasText: GUEST_NAME });
    await expect(row).toContainText(GUEST_EMAIL);

    // Edit
    await row.getByRole("button", { name: `${bn.admin.guests.edit}: ${GUEST_NAME}` }).click();
    const dialog = admin.getByRole("dialog");
    await dialog.getByLabel(bn.admin.guests.phone).fill("01711000000");
    await dialog.getByRole("button", { name: bn.admin.guests.save }).click();
    await expect(dialog).toHaveCount(0);
    await expect(row).toContainText("01711000000");

    // Merge
    await admin.getByLabel(bn.admin.guests.search).fill(`পরীক্ষা ${stamp}`);
    const mergeRows = table.getByRole("row").filter({ hasText: "মার্জ" });
    await expect(mergeRows).toHaveCount(2);
    for (const r of await mergeRows.all()) await r.getByRole("checkbox").check();
    await admin.getByRole("button", { name: bn.admin.guests.mergeButton }).click();
    const confirm = admin.getByRole("dialog");
    await expect(confirm).toContainText(bn.admin.guests.mergeKeep);
    await confirm.getByRole("button", { name: bn.admin.guests.mergeButton }).click();
    await expect(table.getByRole("row").filter({ hasText: "মার্জ" })).toHaveCount(1);

    // Delete
    const left = table.getByRole("row").filter({ hasText: "মার্জ" });
    await left.getByRole("button", { name: new RegExp(`^${bn.admin.guests.remove}:`) }).click();
    await admin
      .getByRole("dialog")
      .getByRole("button", { name: bn.admin.guests.remove })
      .click();
    await expect(table.getByRole("row").filter({ hasText: "মার্জ" })).toHaveCount(0);
  } finally {
    await admin.context().close();
  }
});

test("officers cannot open the admin page or its API", async () => {
  await dd1.goto("/admin/guests");
  await expect(dd1.getByRole("heading", { name: bn.admin.guests.title })).toHaveCount(0);
  const res = await dd1.request.get("/api/v1/guest-contacts");
  expect(res.status()).toBe(403);
});
