import { expect, test } from "@playwright/test";
import {
  apiAsPage,
  cancelLeftovers,
  cancelMeetingAs,
  createMeetingAs,
  dhakaDate,
  dhakaIso,
  pageAs,
  uniqueTitle,
} from "./support/helpers";

test("dashboard lists today's meeting created through the API", async ({ browser }) => {
  const page = await pageAs(browser, "officer");
  await page.goto("/dashboard");
  await cancelLeftovers(page); // earlier runs: same officer, same time → 409

  // Starts one minute ago (allowed: up to 5 min in the past) so it is "today" even near midnight.
  const title = uniqueTitle("Dashboard");
  const start = new Date(Date.now() - 60_000);
  const meeting = await createMeetingAs(page, {
    title,
    startAt: start.toISOString(),
    endAt: new Date(start.getTime() + 30 * 60_000).toISOString(),
  });

  try {
    await page.reload();
    const row = page.getByRole("row").filter({ hasText: title });
    await expect(row).toBeVisible();
    await expect(row).toContainText("কক্ষ ৫০১");
    await expect(row).toContainText("আয়োজক"); // my role
    await expect(row).toContainText("চলমান"); // status SCHEDULED (v1.15)
    // Times are shown with Bangla digits (the browser runs in UTC; the UI shows Dhaka time).
    await expect(row.getByRole("cell").first()).toHaveText(/[০-৯]+:[০-৯]{2}/);

    // The other tabs load too.
    await page.getByRole("tab", { name: "এই সপ্তাহ" }).click();
    await expect(page.getByRole("row").filter({ hasText: title })).toBeVisible();
    await page.getByRole("tab", { name: "এই মাস" }).click();
    await expect(page.getByRole("row").filter({ hasText: title })).toBeVisible();
    // v1.22: "এই বছর" comes after "এই মাস" and lists today's meeting too.
    await expect(page.getByRole("tab")).toHaveText(["আজ", "এই সপ্তাহ", "এই মাস", "এই বছর"]);
    await page.getByRole("tab", { name: "এই বছর" }).click();
    await expect(page.getByRole("row").filter({ hasText: title })).toBeVisible();

    // v1.22: the today summary has no "মোট ঘণ্টা" card (the report pages keep their hours).
    const summary = page.getByRole("region", { name: "আজকের Summary" });
    await expect(summary).toContainText("মোট সভা");
    await expect(summary).not.toContainText("মোট ঘণ্টা");

    // Phone width: the sidebar becomes a menu button with a drawer.
    await page.setViewportSize({ width: 390, height: 800 });
    await page.getByRole("button", { name: "মেনু", exact: true }).click();
    const drawer = page.getByRole("dialog", { name: "মেনু" });
    await drawer.getByRole("link", { name: "কনকারেন্ট সভা" }).click();
    await expect(page).toHaveURL(/\/conflicts$/);
  } finally {
    await cancelMeetingAs(page, meeting.id);
    await page.context().close();
  }
});

/**
 * v1.15 (SPEC.md §13.20): the status filter under the period tabs — "চলমান" by default, each
 * button, and its combination with the period tabs (the filter is kept when the tab changes).
 */
test("dashboard status filter: default চলমান, each button, kept across the period tabs", async ({
  browser,
}) => {
  const now = Date.now();
  const at = (minutes: number) => new Date(now + minutes * 60_000).toISOString();
  // All three meetings must fall on today (Dhaka) — skip the last 40 minutes before midnight.
  test.skip(
    dhakaDate(0, new Date(now + 40 * 60_000)) !== dhakaDate(0, new Date(now)),
    "too close to midnight in Dhaka",
  );

  const page = await pageAs(browser, "officer");
  await page.goto("/dashboard");
  await cancelLeftovers(page);

  const done = await createMeetingAs(page, {
    title: uniqueTitle("Filter done"),
    startAt: at(-2), // started (completing needs the start), allowed up to 5 min in the past
    endAt: at(8),
  });
  const open = await createMeetingAs(page, {
    title: uniqueTitle("Filter open"),
    startAt: at(10),
    endAt: at(20),
  });
  const gone = await createMeetingAs(page, {
    title: uniqueTitle("Filter gone"),
    startAt: at(25),
    endAt: at(35),
  });

  try {
    await apiAsPage(page, "POST", `/meetings/${done.id}/complete`, { notes: null });
    await cancelMeetingAs(page, gone.id);
    await page.reload();

    const filter = page.getByRole("group", { name: "সভার অবস্থা" });
    const button = (name: string) => filter.getByRole("button", { name, exact: true });
    const row = (title: string) => page.getByRole("row").filter({ hasText: title });
    const expectRows = async (shown: string[], hidden: string[]) => {
      for (const title of shown) await expect(row(title)).toBeVisible();
      for (const title of hidden) await expect(row(title)).toHaveCount(0);
    };

    // Order, no counts, default "চলমান".
    await expect(filter.getByRole("button")).toHaveText(["সকল", "চলমান", "সম্পন্ন"]);
    await expect(button("চলমান")).toHaveAttribute("aria-pressed", "true");
    await expect(button("সকল")).toHaveAttribute("aria-pressed", "false");
    await expectRows([open.title], [done.title, gone.title]);

    await button("সম্পন্ন").click();
    await expect(button("সম্পন্ন")).toHaveAttribute("aria-pressed", "true");
    await expect(button("চলমান")).toHaveAttribute("aria-pressed", "false");
    await expectRows([done.title], [open.title, gone.title]);

    await button("সকল").click();
    await expectRows([done.title, open.title, gone.title], []);

    // Combination with the period tabs: the chosen filter stays.
    await button("সম্পন্ন").click();
    await page.getByRole("tab", { name: "এই সপ্তাহ" }).click();
    await expect(button("সম্পন্ন")).toHaveAttribute("aria-pressed", "true");
    await expectRows([done.title], [open.title, gone.title]);

    await button("চলমান").click();
    await page.getByRole("tab", { name: "এই মাস" }).click();
    await expect(button("চলমান")).toHaveAttribute("aria-pressed", "true");
    await expectRows([open.title], [done.title, gone.title]);

    // v1.22: "এই বছর" works with the filter too.
    await page.getByRole("tab", { name: "এই বছর" }).click();
    await expect(button("চলমান")).toHaveAttribute("aria-pressed", "true");
    await expectRows([open.title], [done.title, gone.title]);
    await button("সম্পন্ন").click();
    await expectRows([done.title], [open.title, gone.title]);
    await button("চলমান").click();

    await page.getByRole("tab", { name: "আজ" }).click();
    await expect(button("চলমান")).toHaveAttribute("aria-pressed", "true");
    await expectRows([open.title], [done.title, gone.title]);
  } finally {
    await cancelMeetingAs(page, open.id);
    await cancelMeetingAs(page, gone.id);
    await page.context().close();
  }
});

/**
 * v1.22 (SPEC.md §13.20): "এই বছর" loads in pages of 50 with "আরও দেখুন". The year list is mocked
 * with 60 meetings, so the test does not depend on the officer's real meetings.
 */
test("dashboard: এই বছর pages with আরও দেখুন", async ({ browser }) => {
  const page = await pageAs(browser, "officer");
  const year = Number(dhakaDate(0).slice(0, 4));
  const yearFrom = dhakaIso(`${year}-01-01`, "00:00");
  const yearTo = dhakaIso(`${year + 1}-01-01`, "00:00");
  const TOTAL = 60;
  const meeting = (i: number) => ({
    id: `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`,
    title: `বছরের সভা ${i}`,
    startAt: dhakaIso(`${year}-01-02`, `10:${String(i % 60).padStart(2, "0")}`),
    endAt: dhakaIso(`${year}-01-02`, "11:30"),
    room: "কক্ষ ১",
    onlineLink: null,
    status: "SCHEDULED",
    priority: 5,
    organizer: {
      id: "00000000-0000-4000-8000-000000000999",
      nameBn: "আয়োজক",
      nameEn: "Organizer",
      designation: null,
      wing: null,
    },
    myRole: "MEMBER",
    decisionFileCount: 0,
    decisionStatus: null,
    minutesRequired: true,
    hasNotice: false,
    noticeMime: null,
    decisionViewable: false,
  });
  const pages: number[] = [];
  await page.route("**/api/v1/meetings?*", (route) => {
    const url = new URL(route.request().url());
    if (url.searchParams.get("from") !== yearFrom || url.searchParams.get("to") !== yearTo)
      return route.fallback();
    const p = Number(url.searchParams.get("page") ?? "1");
    const limit = Number(url.searchParams.get("limit"));
    pages.push(p);
    const all = Array.from({ length: TOTAL }, (_, i) => meeting(i + 1));
    return route.fulfill({
      json: {
        items: all.slice((p - 1) * limit, p * limit),
        total: TOTAL,
        page: p,
        limit,
        totalPages: Math.ceil(TOTAL / limit),
      },
    });
  });

  try {
    await page.goto("/dashboard");
    await page
      .getByRole("group", { name: "সভার অবস্থা" })
      .getByRole("button", { name: "সকল", exact: true })
      .click();
    await page.getByRole("tab", { name: "এই বছর" }).click();
    const rows = page.getByRole("row").filter({ hasText: "বছরের সভা" });
    await expect(rows).toHaveCount(50);
    const more = page.getByRole("button", { name: "আরও দেখুন" });
    await more.click();
    await expect(rows).toHaveCount(TOTAL);
    await expect(more).toHaveCount(0);
    expect(pages).toEqual([1, 2]);
  } finally {
    await page.context().close();
  }
});
