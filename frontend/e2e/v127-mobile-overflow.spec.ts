import { expect, test, type Browser, type Page } from "@playwright/test";
import { bn } from "../messages/bn";
import {
  cancelMeetingAs,
  createMeetingAs,
  dhakaDate,
  dhakaIso,
  pageAs,
  uniqueTitle,
} from "./support/helpers";
import { expectNoOverflow, expectPopupsInside, phone } from "./support/mobile";
import { langCookie, type OfficerKey } from "./support/officers";

/**
 * v1.27 part A: no page may scroll sideways on a phone (document.scrollWidth <= innerWidth).
 * Chromium runs as an Android phone (isMobile, touch), WebKit as an iPhone. Wide tables scroll
 * inside their own box, so they never widen the page. On failure the message lists the elements
 * that stick out on the right (outermost first), which points at the component to fix.
 * The widths 390 and 412 run only with MOBILE_ALL_WIDTHS=1 (the audit); 360 always runs.
 */
const WIDTHS = process.env.MOBILE_ALL_WIDTHS ? [360, 390, 412] : [360];
const DAY = dhakaDate(13);

/** The notice-fill review with cards of every kind (endpoint mocked, nothing is saved). */
export async function openNoticeReview(page: Page) {
  const ref = (id: string, nameBn: string) => ({
    id,
    nameBn,
    nameEn: nameBn,
    designation: null,
    wing: null,
  });
  const cand = (o: ReturnType<typeof ref>) => ({
    officer: o,
    score: 0.7,
    designationMatch: false,
    wingMatch: false,
  });
  const line = (n: number, text: string, name: string | null = null) => ({
    line: n,
    text,
    name,
    designation: name ? "উপসচিব" : null,
    wing: null,
  });
  const a = ref("00000000-0000-4000-8000-000000000001", "জনাব প্রথম দীর্ঘ নামের কর্মকর্তা");
  const b = ref("00000000-0000-4000-8000-000000000002", "জনাব দ্বিতীয় আরও দীর্ঘ নামের কর্মকর্তা");
  const long =
    "কর্মকর্তা (সকল), অর্থনৈতিক শুমারি প্রকল্প, বিবিএস, আগারগাঁও, ঢাকা। " +
    "অনেক লম্বা অস্পষ্ট লেখা যা OCR ভুল পড়েছে এবং কয়েক লাইন হয়ে গেছে। ".repeat(4);
  await page.route("**/api/v1/meetings/notice-extract", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        method: "OCR",
        fields: {
          title: "মোবাইলে নোটিশ যাচাইয়ের সভা",
          date: DAY,
          startTime: "11:00",
          endTime: "11:45",
          venue: null,
          agenda: null,
        },
        chair: null,
        participants: {
          sure: [{ ...line(1, a.nameBn), match: cand(a) }],
          maybe: [
            {
              ...line(2, "জনাব সম্ভাব্য সদস্য, পরিচালক, পরিকল্পনা ও উন্নয়ন উইং"),
              candidates: [cand(a), cand(b)],
              guestCandidates: [],
            },
          ],
          unmatched: [
            { ...line(3, "জনাব অচেনা, উপসচিব", "অচেনা"), reason: "not-found" },
            { ...line(4, long), reason: "group" },
          ],
          guestSure: [],
        },
        warnings: [],
      }),
    }),
  );
  await page.goto("/meetings/new");
  await page
    .getByTestId("notice-field")
    .getByLabel(bn.notice.label)
    .setInputFiles({
      name: "notice.pdf",
      mimeType: "application/pdf",
      buffer: Buffer.from("%PDF-1.4\n%%EOF\n", "latin1"),
    });
  await page.getByRole("button", { name: bn.noticeFill.button }).click();
  await expect(page.getByTestId("notice-fill-summary")).toBeVisible();
}

let meetingId = "";

test.beforeAll(async ({ browser }) => {
  const dd1 = await pageAs(browser, "dd1");
  try {
    const m = await createMeetingAs(dd1, {
      title: uniqueTitle("মোবাইল লেআউট পরীক্ষার জন্য একটি বেশ লম্বা শিরোনামের সভা"),
      startAt: dhakaIso(DAY, "10:00"),
      endAt: dhakaIso(DAY, "11:00"),
    });
    meetingId = m.id;
  } finally {
    await dd1.context().close();
  }
});

test.afterAll(async ({ browser }) => {
  const dd1 = await pageAs(browser, "dd1");
  try {
    if (meetingId) await cancelMeetingAs(dd1, meetingId);
  } finally {
    await dd1.context().close();
  }
});

async function phonePage(
  browser: Browser,
  browserName: string,
  width: number,
  who: OfficerKey | null,
): Promise<Page> {
  const options = phone(browserName, width);
  if (who) return pageAs(browser, who, "bn", undefined, options);
  const context = await browser.newContext({
    ...options,
    storageState: { cookies: [langCookie("bn")], origins: [] },
  });
  return context.newPage();
}

const PAGES: { who: OfficerKey | null; paths: string[] }[] = [
  { who: null, paths: ["/login", "/app"] },
  {
    who: "dd1",
    paths: [
      "/dashboard",
      "/meetings",
      "/meetings/new",
      "@detail",
      "@edit",
      "@notice-review",
      "/reports?period=month",
      "/reports?period=year",
      "/profile",
      "/notifications",
    ],
  },
  {
    who: "admin",
    paths: ["/admin/users", "/admin/guests", "/admin/wings", "/admin/settings"],
  },
];

for (const width of WIDTHS) {
  for (const group of PAGES) {
    test(`${width}px, ${group.who ?? "public"}: no page scrolls sideways`, async ({
      browser,
      browserName,
    }) => {
      const page = await phonePage(browser, browserName, width, group.who);
      try {
        for (const path of group.paths) {
          if (path === "@notice-review") {
            await openNoticeReview(page);
          } else {
            const url =
              path === "@detail"
                ? `/meetings/${meetingId}`
                : path === "@edit"
                  ? `/meetings/${meetingId}/edit`
                  : path;
            await page.goto(url);
            await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible();
          }
          await expectNoOverflow(page, `${browserName} ${width}px ${path}`);
        }
      } finally {
        await page.context().close();
      }
    });
  }
}

for (const width of WIDTHS) {
  test(`${width}px: menus, panels and dialogs fit the screen`, async ({ browser, browserName }) => {
    const page = await phonePage(browser, browserName, width, "dd1");
    const label = (what: string) => `${browserName} ${width}px ${what}`;
    try {
      await page.goto("/dashboard");
      await page.getByRole("button", { name: bn.common.menu, exact: true }).click();
      await expect(page.getByRole("dialog")).toBeVisible();
      await expectPopupsInside(page, label("drawer"));
      await page.keyboard.press("Escape");
      await expect(page.getByRole("dialog")).toBeHidden();

      await page.getByTestId("notifications-button").click();
      await expectPopupsInside(page, label("notification panel"));
      await page.keyboard.press("Escape");

      await page.getByTestId("user-menu-button").click();
      await expect(page.getByTestId("user-menu-header")).toBeVisible();
      await expectPopupsInside(page, label("user menu"));
      await page.keyboard.press("Escape");

      await page.goto(`/meetings/${meetingId}`);
      await page.getByRole("button", { name: bn.meetingDetail.cancel, exact: true }).click();
      await expect(page.getByRole("dialog")).toBeVisible();
      await expectPopupsInside(page, label("cancel dialog"));
      await page.keyboard.press("Escape");

      await page.goto("/meetings");
      await page.getByRole("button", { name: bn.rowMenu.button }).first().click();
      await expect(page.getByRole("menu")).toBeVisible();
      await expectPopupsInside(page, label("row menu"));
    } finally {
      await page.context().close();
    }
  });
}
