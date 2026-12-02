import { expect, test } from "@playwright/test";
import { INVALID_LOGIN_MESSAGE, fillLogin, pageAs } from "./support/helpers";
import { credentialsOf } from "./support/officers";

/**
 * v1.24 part 1 (SPEC.md §9.15): "অনুরোধ নম্বর" / "Request ID" only for a SUPER_ADMIN. The backend
 * sends the id to nobody else, and the UI shows the line only when the response has one.
 */
test.describe("v1.24 request id", () => {
  test("login error: the unchanged message and no request id", async ({ page }) => {
    const officer = credentialsOf("officer");
    await page.goto("/login");
    const [response] = await Promise.all([
      page.waitForResponse((r) => r.url().includes("/api/v1/auth/login")),
      fillLogin(page, officer.loginEmail, `${officer.password}x`),
    ]);
    expect(response.status()).toBe(401);
    expect(response.headers()["x-request-id"]).toBeUndefined();
    expect(await response.json()).not.toHaveProperty("requestId");

    const alert = page.getByRole("alert").filter({ hasText: /\S/ });
    await expect(alert.getByRole("paragraph").first()).toHaveText(INVALID_LOGIN_MESSAGE);
    await expect(page.locator("[data-request-id]")).toHaveCount(0);
    await expect(page.getByText("অনুরোধ নম্বর")).toHaveCount(0);
  });

  test("a logged-in officer's error shows no request id", async ({ browser }) => {
    const page = await pageAs(browser, "officer");
    const [response] = await Promise.all([
      page.waitForResponse((r) => r.url().includes("/api/v1/meetings/") && r.status() >= 400),
      page.goto("/meetings/00000000-0000-4000-8000-000000000000"),
    ]);
    expect(response.headers()["x-request-id"]).toBeUndefined();
    await expect(page.locator("[data-request-id]")).toHaveCount(0);
    await page.context().close();
  });

  test("when a response carries an id (SUPER_ADMIN), the line is shown under the message", async ({
    page,
  }) => {
    // The SUPER_ADMIN's password is not used in tests: a SUPER_ADMIN error answer is simulated.
    await page.route("**/api/v1/auth/login", (route) =>
      route.fulfill({
        status: 401,
        headers: { "x-request-id": "sa-req-v124-0001" },
        json: {
          statusCode: 401,
          message: INVALID_LOGIN_MESSAGE,
          error: "Unauthorized",
          code: "AUTH_INVALID_CREDENTIALS",
          requestId: "sa-req-v124-0001",
        },
      }),
    );
    await page.goto("/login");
    await fillLogin(page, "someone@example.test", "Whatever123");
    const alert = page.getByRole("alert").filter({ hasText: /\S/ });
    await expect(alert.getByRole("paragraph").first()).toHaveText(INVALID_LOGIN_MESSAGE);
    await expect(alert.locator("[data-request-id]")).toHaveText(
      "অনুরোধ নম্বর: sa-req-v124-0001",
    );
  });
});
