import { describe, expect, it } from "vitest";
import { shouldOfferAndroidApp } from "@/lib/mobile-app";

/** v1.25 part 2: the "মোবাইল অ্যাপ" link only in Android browsers, never inside the app. */
describe("shouldOfferAndroidApp", () => {
  const chromeAndroid =
    "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 Mobile Safari/537.36";

  it("Android browsers → yes", () => {
    expect(shouldOfferAndroidApp(chromeAndroid)).toBe(true);
    expect(
      shouldOfferAndroidApp("Mozilla/5.0 (Android 13; Mobile; rv:140.0) Gecko/140.0 Firefox/140.0"),
    ).toBe(true);
  });

  it("inside the app (BBSMeetingApp in the user agent) → no", () => {
    expect(
      shouldOfferAndroidApp(
        "Mozilla/5.0 (Linux; Android 14; Pixel 8; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/158.0.0.0 Mobile Safari/537.36 BBSMeetingApp/1.0.0",
      ),
    ).toBe(false);
  });

  it("desktop, iPhone, empty → no", () => {
    expect(
      shouldOfferAndroidApp(
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 Safari/537.36",
      ),
    ).toBe(false);
    expect(
      shouldOfferAndroidApp(
        "Mozilla/5.0 (iPhone; CPU iPhone OS 19_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/19.0 Mobile/15E148 Safari/604.1",
      ),
    ).toBe(false);
    expect(shouldOfferAndroidApp("")).toBe(false);
    expect(shouldOfferAndroidApp(null)).toBe(false);
    expect(shouldOfferAndroidApp(undefined)).toBe(false);
  });

  it("does not match words that only contain 'android'", () => {
    expect(shouldOfferAndroidApp("SomeBot/1.0 (+androidish.example)")).toBe(false);
  });
});
