import { expect, test, type Locator, type Page, type Route } from "@playwright/test";
import { bn } from "../messages/bn";
import { dhakaDate, nameOf, pageAs, userIdOf } from "./support/helpers";

/**
 * v1.24 part 2 (SPEC.md §13.23, sample docs/samples/v1.24/notice-buttons-sample.png): the buttons
 * and cards of the notice-fill review. The endpoint is mocked; the officers are real test officers.
 * Nothing is saved.
 */
const PDF = Buffer.from(
  "%PDF-1.4\n1 0 obj << /Type /Catalog >> endobj\ntrailer << /Root 1 0 R >>\n%%EOF\n",
  "latin1",
);
const EXTRACT = "**/api/v1/meetings/notice-extract";
const LONG =
  "কর্মকর্তা (সকল), অর্থনৈতিক শুমারি প্রকল্প, বিবিএস, আগারগাঁও, ঢাকা। " +
  "অনেক লম্বা অস্পষ্ট লেখা যা OCR ভুল পড়েছে এবং কয়েক লাইন হয়ে গেছে। ".repeat(6);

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

async function officer(page: Page, key: "dd2" | "so" | "dg") {
  const p = await pageAs(page.context().browser()!, key);
  const id = await userIdOf(p);
  await p.context().close();
  return ref(id, nameOf(key));
}

async function openReview(page: Page) {
  const [dd2, so, dg] = [
    await officer(page, "dd2"),
    await officer(page, "so"),
    await officer(page, "dg"),
  ];
  await page.route(EXTRACT, (route: Route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        method: "OCR",
        fields: {
          title: "বোতামের সভা",
          date: dhakaDate(63),
          startTime: "11:00",
          endTime: "11:45",
          venue: null,
          agenda: null,
        },
        chair: null,
        participants: {
          sure: [{ ...line(1, nameOf("dd2")), match: cand(dd2) }],
          maybe: [
            {
              ...line(2, "জনাব সম্ভাব্য সদস্য, পরিচালক"),
              candidates: [cand(so), cand(dg)],
              guestCandidates: [],
            },
          ],
          unmatched: [
            { ...line(3, "জনাব অচেনা, উপসচিব", "অচেনা"), reason: "not-found" },
            { ...line(4, LONG), reason: "group" },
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
    .setInputFiles({ name: "notice.pdf", mimeType: "application/pdf", buffer: PDF });
  await page.getByRole("button", { name: bn.noticeFill.button }).click();
  await expect(page.getByTestId("notice-fill-summary")).toBeVisible();
}

const style = (l: Locator, prop: string) =>
  l.evaluate((el, p) => getComputedStyle(el).getPropertyValue(p), prop);

test("headings with count chips, the instruction line and the sure card", async ({ browser }) => {
  const page = await pageAs(browser, "dd1");
  try {
    await openReview(page);
    await expect(page.getByTestId("notice-fill-instruction")).toHaveText(
      bn.noticeFill.instruction.join(""),
    );
    const chip = (section: string) => page.getByTestId(section).locator("[data-count-chip]");
    await expect(chip("notice-fill-sure")).toHaveText("১");
    await expect(chip("notice-fill-sure")).toHaveAttribute("data-count-chip", "green");
    await expect(chip("notice-fill-maybe")).toHaveText("১");
    await expect(chip("notice-fill-maybe")).toHaveAttribute("data-count-chip", "amber");
    await expect(chip("notice-fill-unmatched")).toHaveText("২");
    await expect(chip("notice-fill-unmatched")).toHaveAttribute("data-count-chip", "grey");
    await expect(page.getByTestId("notice-fill-sure")).toContainText(
      `${bn.noticeFill.addedPrefix} ${nameOf("dd2")}`,
    );
    // The ✓ is an aria-hidden glyph.
    await expect(page.getByTestId("notice-fill-sure").locator("[data-v124-glyph]")).toHaveAttribute(
      "aria-hidden",
      "true",
    );
    // Every card of an open line has "নোটিশে লেখা:" and the text in a light box.
    await expect(
      page.getByTestId("notice-fill-unmatched").getByText(bn.noticeFill.inNotice),
    ).toHaveCount(2);
  } finally {
    await page.context().close();
  }
});

test("hover and focus: officer, guest and dismiss buttons", async ({ browser, browserName }) => {
  const page = await pageAs(browser, "dd1");
  try {
    await openReview(page);
    const maybe = page.getByTestId("notice-fill-maybe");
    const candidate = maybe.locator("[data-candidate-button]").first();
    await expect(candidate).toHaveClass(/enabled:hover:bg-brand-800/);
    await expect(candidate).toHaveClass(/enabled:hover:-translate-y-px/);
    await expect(candidate).toHaveClass(/enabled:active:bg-brand-900/);
    expect(await style(candidate, "cursor")).toBe("pointer");
    expect(await style(candidate, "background-color")).toBe("rgb(255, 255, 255)");
    await candidate.hover();
    await expect.poll(() => style(candidate, "background-color")).toBe("rgb(1, 86, 63)");
    await expect.poll(() => style(candidate, "color")).toBe("rgb(255, 255, 255)");
    // Tailwind v4 writes the lift to the CSS `translate` property (not `transform`).
    await expect.poll(() => style(candidate, "translate")).toMatch(/-1px/);
    expect(await style(candidate, "box-shadow")).not.toBe("none");

    const guest = maybe.getByRole("button", { name: bn.noticeFill.addAsGuest });
    await expect(guest).toHaveClass(/enabled:hover:bg-info-tint/);
    expect(await style(guest, "cursor")).toBe("pointer");
    expect(await style(guest, "font-weight")).toBe("600");
    await guest.hover();
    await expect.poll(() => style(guest, "background-color")).toBe("rgb(239, 246, 255)");

    const dismiss = maybe.getByRole("button", { name: bn.noticeFill.dismiss });
    await expect(dismiss).toHaveClass(/enabled:hover:bg-red-50/);
    await dismiss.hover();
    await expect.poll(() => style(dismiss, "background-color")).toBe("rgb(253, 240, 241)");
    await expect.poll(() => style(dismiss, "color")).toBe("rgb(176, 28, 40)");

    // Keyboard focus: the visible ring, and the candidate fills like on hover.
    await page.mouse.move(0, 0);
    const last = maybe.locator("[data-candidate-button]").last();
    // Safari's Tab key skips buttons by default (only form fields), so the Shift+Tab step is
    // Chromium only. WebKit: a Tab press first (its focus-visible heuristic then sees a keyboard
    // user; a lone Shift does not count), then the button is focused directly (as header.spec.ts).
    await guest.focus();
    if (browserName !== "webkit") {
      await page.keyboard.press("Shift+Tab");
    } else {
      await page.keyboard.press("Tab");
      await last.focus();
    }
    await expect(last).toBeFocused();
    expect(await style(last, "outline-style")).toBe("solid");
    await expect.poll(() => style(last, "background-color")).toBe("rgb(1, 86, 63)");
  } finally {
    await page.context().close();
  }
});

test("add, guest, dismiss and undo show the card's result", async ({ browser }) => {
  const page = await pageAs(browser, "dd1");
  try {
    await openReview(page);
    const maybe = page.getByTestId("notice-fill-maybe");
    await maybe.getByRole("button", { name: new RegExp(nameOf("so")) }).click();
    await expect(page.getByTestId("selected-people")).toContainText(nameOf("so"));
    const added = maybe.locator('[data-review-state="added"]');
    await expect(added).toContainText(`${bn.noticeFill.addedPrefix} ${nameOf("so")}`);
    await expect(maybe.locator("[data-candidate-button]")).toHaveCount(0);

    const unmatched = page.getByTestId("notice-fill-unmatched");
    const stranger = unmatched.getByRole("listitem").filter({ hasText: "অচেনা" });
    await stranger.getByRole("button", { name: bn.noticeFill.addAsGuest }).click();
    // v1.24 part 3: the notice text exactly as written.
    await expect(page.locator("#guest-name")).toHaveValue("জনাব অচেনা, উপসচিব");
    await expect(stranger).toHaveAttribute("data-review-state", "guest");
    await expect(stranger).toContainText(bn.noticeFill.addedAsGuest);

    const group = unmatched.getByRole("listitem").filter({ hasText: "অর্থনৈতিক শুমারি" });
    await group.getByRole("button", { name: bn.noticeFill.dismiss }).click();
    await expect(group).toHaveAttribute("data-review-state", "dismissed");
    await expect(group).toContainText(`${bn.noticeFill.dismissed} · ${bn.noticeFill.undo}`);
    await expect(group.getByRole("button", { name: bn.noticeFill.addAsGuest })).toHaveCount(0);

    await group.getByRole("button", { name: bn.noticeFill.undo }).click();
    await expect(group).toHaveAttribute("data-review-state", "open");
    await expect(group.getByRole("button", { name: bn.noticeFill.addAsGuest })).toBeVisible();
    // The counts never change: cards stay in their section.
    await expect(unmatched.locator("[data-count-chip]")).toHaveText("২");
  } finally {
    await page.context().close();
  }
});

test("long notice text is clamped to two lines with আরও দেখুন / কম দেখুন", async ({ browser }) => {
  const page = await pageAs(browser, "dd1");
  try {
    await openReview(page);
    const unmatched = page.getByTestId("notice-fill-unmatched");
    const group = unmatched.getByRole("listitem").filter({ hasText: "অর্থনৈতিক শুমারি" });
    const text = group.locator("[data-clamped-text]");
    await expect(text).toHaveAttribute("data-clamped-text", "clamped");
    const more = group.getByRole("button", { name: bn.noticeFill.showMore });
    await expect(more).toHaveAttribute("aria-expanded", "false");
    const clampedHeight = (await text.boundingBox())!.height;
    await more.click();
    await expect(text).toHaveAttribute("data-clamped-text", "expanded");
    const less = group.getByRole("button", { name: bn.noticeFill.showLess });
    await expect(less).toHaveAttribute("aria-expanded", "true");
    expect((await text.boundingBox())!.height).toBeGreaterThan(clampedHeight);
    await less.click();
    await expect(text).toHaveAttribute("data-clamped-text", "clamped");

    // A short line has no toggle.
    const stranger = unmatched.getByRole("listitem").filter({ hasText: "অচেনা" });
    await expect(stranger.getByRole("button", { name: bn.noticeFill.showMore })).toHaveCount(0);
  } finally {
    await page.context().close();
  }
});
