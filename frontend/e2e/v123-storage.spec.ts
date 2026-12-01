import { expect, test, type Page } from "@playwright/test";
import { bn } from "../messages/bn";
import { apiAsPage, pageAs, uniqueTitle } from "./support/helpers";

/**
 * v1.23 part 1 (SPEC.md §6.14): storage limit of meeting files.
 * - /admin/settings: the "ফাইল সংরক্ষণ" section (usage, three settings, Preview, validation);
 * - a file removed by the storage cleanup: the meeting detail page and the minutes page show
 *   "জায়গা খালি করতে ফাইলটি মুছে ফেলা হয়েছে।" with no View / Download. The browser cannot reach the
 *   database, so the API answers are changed with page.route (the backend side — 410 and
 *   `removed` — is covered by backend/test/storage.e2e-spec.ts and the real cleanup run by
 *   `npm run test:e2e:cleanup`). test-v1.23 part 6: the meeting is in a state the cleanup really
 *   touches (started, a real minutes file uploaded, then COMPLETED); only `removed` is changed.
 */
const s = bn.admin.settings.storage;
const PDF = Buffer.from(
  "%PDF-1.4\n1 0 obj << /Type /Catalog >> endobj\ntrailer << /Root 1 0 R >>\n%%EOF\n",
  "latin1",
);
const MINUTES_NAME = "সংরক্ষণ কার্যবিবরণী.pdf";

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

/**
 * Marks the notice and every attachment of `id` as removed in the API answers (fake rows), and every
 * REAL minutes file as removed (same ids and names, only `removed: true`).
 */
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
    const json = (await res.json()) as { files: Array<Record<string, unknown>> };
    await route.fulfill({
      response: res,
      json: { ...json, files: json.files.map((f) => ({ ...f, removed: true })) },
    });
  });
}

test("a file removed to free up storage shows the text and no View button", async ({ browser }) => {
  const org = await pageAs(browser, "dd1");
  const admin = await pageAs(browser, "admin");
  // Started one minute ago (allowed: up to 5 min in the past), so minutes can be uploaded and the
  // meeting completed: the cleanup only removes files of COMPLETED / CANCELLED meetings (SPEC.md §6.14).
  const start = new Date(Date.now() - 60_000);
  const meeting = await apiAsPage<{ id: string }>(org, "POST", "/meetings", {
    title: uniqueTitle("সংরক্ষণ"),
    startAt: start.toISOString(),
    endAt: new Date(start.getTime() + 20 * 60_000).toISOString(),
    room: "কক্ষ ৫০২",
    participantIds: [],
  });
  try {
    // The real minutes page first: the uploaded file has View / Download.
    await org.goto(`/meetings/${meeting.id}/decision`);
    await org.getByLabel(bn.decisions.pickLabel).setInputFiles({
      name: MINUTES_NAME,
      mimeType: "application/pdf",
      buffer: PDF,
    });
    await org.getByRole("button", { name: bn.decisions.uploadButton, exact: true }).click();
    const files = org.getByTestId("decision-files");
    await expect(files).toContainText(MINUTES_NAME);
    await expect(files.getByRole("button", { name: bn.fileViewer.view })).toHaveCount(1);
    await apiAsPage(org, "POST", `/meetings/${meeting.id}/complete`, {});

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

    // Minutes page: the same real file row now has the text instead of View / Download, and the
    // minutes stay Complete (§6.9).
    await org.goto(`/meetings/${meeting.id}/decision`);
    await expect(files).toContainText(MINUTES_NAME);
    await expect(files).toContainText(bn.fileViewer.removedForStorage);
    await expect(files.getByRole("button", { name: bn.fileViewer.view })).toHaveCount(0);
    await expect(files.getByRole("button", { name: bn.fileViewer.download })).toHaveCount(0);
    await expect(org.getByTestId("decision-status")).toHaveText("Complete");
  } finally {
    // A completed meeting cannot be cancelled: the admin hard-deletes it (also its files on disk).
    await apiAsPage(admin, "DELETE", `/meetings/${meeting.id}`);
    await admin.context().close();
    await org.context().close();
  }
});
