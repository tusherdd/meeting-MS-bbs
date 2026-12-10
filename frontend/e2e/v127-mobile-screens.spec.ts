import { expect, test, type Page } from "@playwright/test";
import { pageAs } from "./support/helpers";
import { phone, settle } from "./support/mobile";

/**
 * v1.27 part A: screenshots of the two pages that broke on phones, at 360 px (Chromium as an
 * Android phone, WebKit as an iPhone). Only regions whose content is fixed are compared:
 * - the first card of "নতুন সভা" (date and time values masked: they default to today);
 * - the chart "দিনভিত্তিক সভার সংখ্যা" / "মাসভিত্তিক …" with a fixed November 2026 / year 2026
 *   (the report response is the real one with a fixed summary).
 * Baselines: e2e/v127-mobile-screens.spec.ts-snapshots/ (update with --update-snapshots after a
 * deliberate change, and check the new pictures by eye).
 */
const WIDTH = 360;

async function fixReport(page: Page) {
  await page.route("**/api/v1/reports/me?**", async (route) => {
    const res = await route.fetch();
    const body = (await res.json()) as {
      period: { period: string };
      summary: Record<string, unknown>;
    };
    const days = [
      "2026-11-02",
      "2026-11-03",
      "2026-11-09",
      "2026-11-17",
      "2026-11-25",
      "2026-11-30",
    ];
    const months = ["2026-02-10", "2026-05-12", "2026-11-03", "2026-12-01"];
    const source = body.period.period === "month" ? days : months;
    body.summary = {
      ...body.summary,
      byDay: source.map((date, i) => ({ date, meetings: (i % 3) + 1, hours: 1 })),
    };
    await route.fulfill({ response: res, json: body });
  });
}

test("meeting form card at 360 px", async ({ browser, browserName }) => {
  // A tall screen: the whole card is visible without scrolling, so the sticky header (with the
  // live unread count) never lies over it in the picture.
  const page = await pageAs(browser, "dd1", "bn", undefined, {
    ...phone(browserName, WIDTH),
    viewport: { width: WIDTH, height: 1600 },
  });
  try {
    await page.goto("/meetings/new");
    const card = page.locator("form section").first();
    await expect(card.locator("#date")).toBeVisible();
    await settle(page);
    // Fits the screen: the card and every field inside it.
    const box = (await card.boundingBox())!;
    expect(box.x + box.width).toBeLessThanOrEqual(WIDTH);
    for (const id of ["#title", "#date", "#startTime", "#endTime", "#room"]) {
      const b = (await card.locator(id).boundingBox())!;
      expect(b.x + b.width, id).toBeLessThanOrEqual(box.x + box.width);
    }
    await expect(card).toHaveScreenshot(`meeting-form-${WIDTH}.png`, {
      mask: [card.locator("#date, #startTime, #endTime")],
      maxDiffPixelRatio: 0.01,
    });
  } finally {
    await page.context().close();
  }
});

test("reports chart at 360 px: day and month labels", async ({ browser, browserName }) => {
  const page = await pageAs(browser, "dd1", "bn", undefined, phone(browserName, WIDTH));
  try {
    await fixReport(page);
    const chart = page.getByTestId("meetings-chart");
    const visibleLabels = () =>
      page
        .getByTestId("chart-labels")
        .locator("span")
        .evaluateAll((spans) =>
          spans.filter((s) => s.getBoundingClientRect().width > 0).map((s) => s.textContent),
        );

    // November 2026, 30 day bars: every 5th day, complete (never clipped to one digit).
    await page.goto("/reports?period=month&date=2026-11-15");
    await expect(chart).toBeVisible();
    await settle(page);
    expect(await visibleLabels()).toEqual(["১", "৬", "১১", "১৬", "২১", "২৬"]);
    // The bars and the labels share the chart's full width.
    const widths = await chart
      .locator("ul")
      .evaluateAll((uls) => uls.map((u) => Math.round(u.getBoundingClientRect().width)));
    expect(new Set(widths).size).toBe(1);
    const cb = (await chart.boundingBox())!;
    expect(cb.x + cb.width).toBeLessThanOrEqual(WIDTH);
    await expect(chart).toHaveScreenshot(`reports-chart-day-${WIDTH}.png`, {
      maxDiffPixelRatio: 0.01,
    });

    // Year 2026, 12 month bars: every 3rd month name.
    await page.goto("/reports?period=year&date=2026-11-15");
    await expect(chart).toBeVisible();
    await settle(page);
    // (Names not spelled out here: the nukta rule of bangla-source.spec.ts.) Four whole labels
    // (January, April, July, October) that do not overlap and stay inside the chart.
    expect(await visibleLabels()).toHaveLength(4);
    const boxes = await page
      .getByTestId("chart-labels")
      .locator("span")
      .evaluateAll((spans) =>
        spans
          .map((s) => s.getBoundingClientRect())
          .filter((r) => r.width > 0)
          .map((r) => ({ left: r.left, right: r.right })),
      );
    const yb = (await chart.boundingBox())!;
    boxes.forEach((r, i) => {
      expect(r.left).toBeGreaterThanOrEqual(yb.x - 0.5);
      expect(r.right).toBeLessThanOrEqual(yb.x + yb.width + 0.5);
      if (i > 0) expect(r.left).toBeGreaterThan(boxes[i - 1].right);
    });
    await expect(chart).toHaveScreenshot(`reports-chart-month-${WIDTH}.png`, {
      maxDiffPixelRatio: 0.01,
    });
  } finally {
    await page.context().close();
  }
});
