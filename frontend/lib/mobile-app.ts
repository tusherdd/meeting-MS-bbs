/**
 * v1.25 part 2 (SPEC.md §15): when to offer the Android app. Only in Android browsers, never inside
 * the app itself (its WebView adds "BBSMeetingApp/<version>" to the user agent, mobile/lib/config.dart).
 */
export const APP_USER_AGENT_MARK = "BBSMeetingApp";

export function shouldOfferAndroidApp(userAgent: string | null | undefined): boolean {
  if (!userAgent) return false;
  return /\bAndroid\b/i.test(userAgent) && !userAgent.includes(APP_USER_AGENT_MARK);
}
