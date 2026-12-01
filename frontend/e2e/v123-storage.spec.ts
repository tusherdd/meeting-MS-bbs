import { expect, test, type Page } from "@playwright/test";
import { bn } from "../messages/bn";
import {
  apiAsPage,
  cancelMeetingAs,
  createMeetingAs,
  dhakaDate,
  dhakaIso,
  pageAs,
  uniqueTitle,
} from "./support/helpers";

/**
 * v1.23 part 1 (SPEC.md §6.14): storage limit of meeting files.
 * - /admin/settings: the "ফাইল সংরক্ষণ" section (usage, three settings, Preview, validation);
 * - a file removed by the storage cleanup: the meeting detail page and the minutes page show
 *   "জায়গা খালি করতে ফাইলটি মুছে ফেলা হয়েছে।" with no View / Download. The browser cannot reach the
 *   database, so the API answers are changed with page.route (the backend side — 410 and
 *   `removed` — is covered by backend/test/storage.e2e-spec.ts).
 */
const s = bn.admin.settings.storage;

interface Settings {
  storageLimitGb: number;
  storageWarningPercent: number;
  storageCleanupEnabled: boolean;
}

test("admin sees the file storage section, saves a setting and previews the cleanup", async ({
  browser,
}) => {
  const admin = await pageAs(browser, "admin");
  const before = await apiAsPage<Settings>(admin, "GET", "/admin/settings");
  try {
    await admin.goto("/admin/settings");
    const section = admin.getByTestId("storage-settings");
    await expect(section.getByRole("heading", { name: s.title })).toBeVisible();
    await expect(section.getByTestId("storage-usage")).toContainText(s.usageLabel);
    await expect(section.getByTestId("storage-usage")).toContainText("GB");
    await expect(section.getByTestId("storage-bar")).toBeAttached();

    const limit = section.getByLabel(s.limitGb);
    const warning = section.getByLabel(s.warningPercent);
    const cleanup = section.getByLabel(s.cleanup);
    await expect(limit).toBeVisible();
    await expect(warning).toBeVisible();
    await expect(cleanup).toBeVisible();

    // Validation: 0 GB is refused in the form.
    await limit.fill("০");
    await section.getByRole("button", { name: bn.common.save }).click();
    await expect(section).toContainText(s.invalidLimit);

    // Bangla digits are accepted; the value is saved.
    const next = before.storageWarningPercent === 85 ? 86 : 85;
    await limit.fill(String(before.storageLimitGb));
    await warning.fill(String(next));
    await section.getByRole("button", { name: bn.common.save }).click();
    await expect(admin.getByText(bn.admin.settings.saved)).toBeVisible();
    const saved = await apiAsPage<Settings>(admin, "GET", "/admin/settings");
    expect(saved.storageWarningPercent).toBe(next);

    // Preview: a status line, nothing deleted.
    await section.getByRole("button", { name: s.preview }).click();
    const preview = section.getByTestId("storage-preview");
    await expect(preview).toBeVisible();
    await expect(preview).toContainText(
      new RegExp(
        [s.previewOff, s.previewNothing, "পরের বার"]
          .map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
          .join("|"),
      ),
    );
  } finally {
    await apiAsPage(admin, "PATCH", "/admin/settings", {
      storageLimitGb: before.storageLimitGb,
      storageWarningPercent: before.storageWarningPercent,
      storageCleanupEnabled: before.storageCleanupEnabled,
    });
    await admin.context().close();
  }
});

/** Marks the notice, every attachment and every minutes file of `id` as removed in the API answers. */
async function markRemoved(page: Page, id: string) {
  const now = new Date().toISOString();
  const uploader = { id: "00000000-0000-4000-8000-000000000001", nameBn: "আপলোডকারী", nameEn: "Uploader" };
  await page.route(`**/api/v1/meetings/${id}`, async (route) => {
    const res = await route.fetch();
    const json = (await res.json()) as Record<string, unknown>;
    await route.fulfill({
      response: res,
      json: {
        ...json,
        hasNotice: true,
        noticeRemoved: true,
        noticeMime: "application/pdf",
        notice: {
          originalName: "পুরোনো নোটিশ.pdf",
          mime: "application/pdf",
          size: 1000,
          uploadedAt: now,
          uploadedBy: uploader,
          canManage: false,
          removed: true,
        },
      },
    });
  });
  await page.route(`**/api/v1/meetings/${id}/attachments`, (route) =>
    route.fulfill({
      json: {
        items: [
          {
            id: "00000000-0000-4000-8000-000000000231",
            name: "পুরোনো সংযুক্তি",
            originalName: "old.pdf",
            mime: "application/pdf",
            size: 1000,
            uploadedAt: now,
            removed: true,
          },
        ],
        canManage: false,
        max: 5,
      },
    }),
  );
  await page.route(`**/api/v1/meetings/${id}/decision`, async (route) => {
    const res = await route.fetch();
    const json = (await res.json()) as Record<string, unknown>;
    await route.fulfill({
      response: res,
      json: {
        ...json,
        status: "COMPLETE",
        files: [
          {
            id: "00000000-0000-4000-8000-000000000232",
            originalName: "পুরোনো কার্যবিবরণী.pdf",
            mime: "application/pdf",
            size: 1000,
            createdAt: now,
            uploadedBy: uploader,
            canDelete: false,
            removed: true,
          },
        ],
      },
    });
  });
}

test("a file removed to free up storage shows the text and no View button", async ({ browser }) => {
  const org = await pageAs(browser, "dd1");
  const date = dhakaDate(59);
  const meeting = await createMeetingAs(org, {
    title: uniqueTitle("সংরক্ষণ"),
    startAt: dhakaIso(date, "08:10"),
    endAt: dhakaIso(date, "08:40"),
  });
  try {
    await markRemoved(org, meeting.id);

    await org.goto(`/meetings/${meeting.id}`);
    const notice = org.getByTestId("meeting-notice");
    await expect(notice).toContainText(bn.fileViewer.removedForStorage);
    await expect(notice.getByRole("button", { name: bn.fileViewer.view })).toHaveCount(0);
    await expect(notice.getByRole("button", { name: bn.fileViewer.download })).toHaveCount(0);

    const attachments = org.getByTestId("meeting-attachments");
    await expect(attachments).toContainText(bn.fileViewer.removedForStorage);
    await expect(attachments.getByRole("button", { name: bn.fileViewer.view })).toHaveCount(0);

    const minutes = org.getByTestId("meeting-minutes");
    await expect(minutes).toContainText(bn.fileViewer.removedForStorage);
    await expect(minutes.getByRole("button", { name: bn.fileViewer.view })).toHaveCount(0);

    // Minutes page: the file row has the text instead of View / Download.
    await org.goto(`/meetings/${meeting.id}/decision`);
    const files = org.getByTestId("decision-files");
    await expect(files).toContainText(bn.fileViewer.removedForStorage);
    await expect(files.getByRole("button", { name: bn.fileViewer.view })).toHaveCount(0);
    await expect(files.getByRole("button", { name: bn.fileViewer.download })).toHaveCount(0);
  } finally {
    await cancelMeetingAs(org, meeting.id);
    await org.context().close();
  }
});
