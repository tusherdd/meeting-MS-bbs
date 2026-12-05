import { expect, test, type Page } from "@playwright/test";
import { pageAs } from "./support/helpers";
import { langCookie } from "./support/officers";

/**
 * v1.25 part 2 (SPEC.md §15): the public page /app "মোবাইল অ্যাপ" and its link (only in Android
 * browsers, never inside the app). The version endpoint is mocked so the test does not need an APK.
 */
const ANDROID_UA =
  "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 Mobile Safari/537.36";
const APP_UA = `${ANDROID_UA} BBSMeetingApp/1.0.0`;

async function mockVersion(page: Page, status: 200 | 404) {
  await page.route("**/api/v1/app/android-version", (route) =>
    status === 200
      ? route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({
            versionCode: 2,
            versionName: "1.0.1",
            apkUrl: "/api/v1/app/android.apk",
            minSupportedVersionCode: 1,
            notes: "",
            apkSize: 18 * 1024 * 1024,
          }),
        })
      : route.fulfill({
          status: 404,
          contentType: "application/json",
          body: JSON.stringify({ statusCode: 404, message: "অ্যাপ এখনো প্রকাশ হয়নি।" }),
        }),
  );
}

test.describe("v1.25 mobile app page", () => {
  test("published: version, size, download button and install steps", async ({ page }) => {
    await page.context().addCookies([langCookie("bn")]);
    await mockVersion(page, 200);
    await page.goto("/app");
    await expect(page.getByRole("heading", { level: 1, name: "মোবাইল অ্যাপ" })).toBeVisible();
    await expect(page.getByTestId("app-version")).toHaveText("১.০.১");
    await expect(page.getByText("১৮ MB")).toBeVisible();
    const download = page.getByRole("link", { name: "অ্যাপ ডাউনলোড করুন" });
    await expect(download).toHaveAttribute("href", "/api/v1/app/android.apk");
    await expect(page.getByText("Install unknown apps", { exact: false })).toBeVisible();
  });

  test("not published (404): the Bangla message, no download button", async ({ page }) => {
    await page.context().addCookies([langCookie("bn")]);
    await mockVersion(page, 404);
    await page.goto("/app");
    await expect(page.getByText("অ্যাপ এখনো প্রকাশ হয়নি")).toBeVisible();
    await expect(page.getByRole("link", { name: "অ্যাপ ডাউনলোড করুন" })).toHaveCount(0);
  });
});

test.describe("v1.25 mobile app link", () => {
  test("login page: shown in an Android browser", async ({ browser }) => {
    const context = await browser.newContext({ userAgent: ANDROID_UA });
    await context.addCookies([langCookie("bn")]);
    const page = await context.newPage();
    await page.goto("/login");
    await page.getByTestId("mobile-app-link").click();
    await expect(page).toHaveURL(/\/app$/);
    await context.close();
  });

  test("login page: hidden inside the app and on desktop", async ({ browser }) => {
    for (const userAgent of [APP_UA, undefined]) {
      const context = await browser.newContext(userAgent ? { userAgent } : {});
      const page = await context.newPage();
      await page.goto("/login");
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      await expect(page.getByTestId("mobile-app-link")).toHaveCount(0);
      await context.close();
    }
  });

  test("user menu: no link on desktop", async ({ browser }) => {
    const page = await pageAs(browser, "officer");
    await page.goto("/dashboard");
    await page.getByTestId("user-menu-button").click();
    await expect(page.getByTestId("user-menu-header")).toBeVisible();
    await expect(page.getByTestId("mobile-app-link")).toHaveCount(0);
    await page.context().close();
  });
});

/**
 * v1.25 app fix: a wide table scrolls inside its own box, never the whole page. The `sr-only`
 * column labels (position: absolute) used to escape the box and widen the page on phones, so the
 * file viewer panel opened scrolled to its empty right half (white panel in the Android app).
 */
test.describe("v1.25 phone width: no page-wide horizontal scroll", () => {
  for (const path of ["/reports", "/meetings", "/dashboard"]) {
    test(`${path} fits a 411 px screen`, async ({ browser }) => {
      const page = await pageAs(browser, "officer");
      await page.setViewportSize({ width: 411, height: 840 });
      await page.goto(path);
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      const width = await page.evaluate(() => ({
        scroll: document.documentElement.scrollWidth,
        inner: window.innerWidth,
      }));
      expect(width.scroll).toBeLessThanOrEqual(width.inner);
      await page.context().close();
    });
  }
});
