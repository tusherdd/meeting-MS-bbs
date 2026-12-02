import { expect, test, type Page, type Route } from "@playwright/test";
import { bn } from "../messages/bn";
import { dhakaDate, nameOf, pageAs, userIdOf } from "./support/helpers";

/**
 * v1.24 part 4 (SPEC.md §6.12): the GROUP card of the notice fill ("<wing>-এর সকল <designation> (N জন)",
 * "সবাইকে যোগ করুন (N জন)" with a dialog to untick people), the head count, the signatory as a member
 * and an arrangement line as a suggestion. The endpoint is mocked; the officers are real test officers.
 */
const PDF = Buffer.from(
  "%PDF-1.4\n1 0 obj << /Type /Catalog >> endobj\ntrailer << /Root 1 0 R >>\n%%EOF\n",
  "latin1",
);
const EXTRACT = "**/api/v1/meetings/notice-extract";
const WING = { id: "w-test", nameBn: "কম্পিউটার উইং", nameEn: "Computer Wing" };
const DESIGNATION = { id: "d-test", nameBn: "সিস্টেম এনালিস্ট", nameEn: "System Analyst" };

type Key = "dd2" | "so" | "dg" | "director";
const person = async (page: Page, key: Key) => {
  const p = await pageAs(page.context().browser()!, key);
  const id = await userIdOf(p);
  await p.context().close();
  return { id, nameBn: nameOf(key), nameEn: nameOf(key), designation: null, wing: null };
};
const line = (n: number, text: string) => ({ line: n, text, name: null, designation: null, wing: null });

async function openReview(page: Page) {
  const [dd2, so, dg, director] = [
    await person(page, "dd2"),
    await person(page, "so"),
    await person(page, "dg"),
    await person(page, "director"),
  ];
  await page.route(EXTRACT, (route: Route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        method: "OCR",
        fields: {
          title: "দলের সভা",
          date: dhakaDate(67),
          startTime: "10:00",
          endTime: "10:45",
          venue: null,
          agenda: null,
        },
        chair: null,
        signatory: {
          status: "sure",
          text: "স্বাক্ষরকারী, যুগ্মপরিচালক",
          name: "স্বাক্ষরকারী",
          designation: "যুগ্মপরিচালক",
          match: { officer: director, score: 1, designationMatch: true, wingMatch: false },
          candidates: [],
          reason: null,
        },
        headCount: 40,
        participants: {
          sure: [],
          maybe: [
            {
              ...line(10, "আয়ন ব্যয়ন কর্মকর্তা, এফএ এন্ড এমআইএস উইং"),
              candidates: [{ officer: dg, score: 1, designationMatch: true, wingMatch: true }],
              guestCandidates: [],
              arrangement: true,
            },
          ],
          unmatched: [],
          guestSure: [],
          groups: [
            {
              ...line(1, "সিস্টেম এনালিস্ট (সকল), কম্পিউটার উইং"),
              designationRef: DESIGNATION,
              wingRef: WING,
              members: [dd2, so, director],
            },
          ],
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

test("group card: label with count, confirm dialog with unticking, never added automatically", async ({
  browser,
}) => {
  const page = await pageAs(browser, "dd1");
  try {
    await openReview(page);
    const chips = page.getByTestId("selected-people");
    // The signatory joined as a member automatically (tagged); the group members did not.
    await expect(chips).toContainText(nameOf("director"));
    await expect(chips).not.toContainText(nameOf("dd2"));
    await expect(page.getByTestId("notice-fill-sure")).toContainText(bn.noticeFill.signatoryTag);

    // The signatory is already in the form → the card offers the two others.
    const card = page.getByTestId("notice-fill-groups").getByRole("listitem");
    await expect(card).toContainText(
      bn.noticeFill.groupLabel(WING.nameBn, DESIGNATION.nameBn, "২"),
    );
    await card.getByRole("button", { name: bn.noticeFill.groupAddAll("২") }).click();

    const dialog = page.getByRole("dialog");
    await expect(dialog).toContainText(bn.noticeFill.groupModalTitle);
    const list = dialog.getByTestId("group-modal-list");
    await expect(list.getByRole("checkbox")).toHaveCount(2);
    await expect(list.getByRole("checkbox", { checked: true })).toHaveCount(2);
    // Untick one, then add.
    await list.getByRole("checkbox", { name: new RegExp(nameOf("so")) }).uncheck();
    await dialog.getByRole("button", { name: bn.noticeFill.groupModalConfirm("১") }).click();
    await expect(dialog).toHaveCount(0);

    await expect(chips).toContainText(nameOf("dd2"));
    await expect(chips).not.toContainText(nameOf("so"));
    await expect(card).toHaveAttribute("data-review-state", "groupAdded");
    await expect(card).toContainText(bn.noticeFill.groupAdded("১"));
  } finally {
    await page.context().close();
  }
});

test("head count line, arrangement line only suggested, group dismiss / undo", async ({ browser }) => {
  const page = await pageAs(browser, "dd1");
  try {
    await openReview(page);
    // 40 in the notice · organizer + the signatory = 2 in the form.
    await expect(page.getByTestId("notice-fill-head-count")).toHaveText(
      bn.noticeFill.headCount("৪০", "২"),
    );
    const maybe = page.getByTestId("notice-fill-maybe");
    await expect(maybe).toContainText(bn.noticeFill.arrangementTag);
    await expect(page.getByTestId("selected-people")).not.toContainText(nameOf("dg"));

    const card = page.getByTestId("notice-fill-groups").getByRole("listitem");
    await card.getByRole("button", { name: bn.noticeFill.dismiss }).click();
    await expect(card).toHaveAttribute("data-review-state", "dismissed");
    await card.getByRole("button", { name: bn.noticeFill.undo }).click();
    await expect(card).toHaveAttribute("data-review-state", "open");
  } finally {
    await page.context().close();
  }
});
