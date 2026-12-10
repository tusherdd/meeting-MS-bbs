import { devices, expect, type BrowserContextOptions, type Page } from "@playwright/test";

/** v1.27: phone emulation and the horizontal-overflow check (e2e/v127-mobile-*.spec.ts). */
const ANDROID_UA =
  "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/146.0.0.0 Mobile Safari/537.36";

export function phone(browserName: string, width: number): BrowserContextOptions {
  if (browserName === "webkit") {
    // The device entry also names its browser (not a context option): leave it out.
    const iphone: BrowserContextOptions & { defaultBrowserType?: string } = {
      ...devices["iPhone 13"],
    };
    delete iphone.defaultBrowserType;
    return { ...iphone, viewport: { width, height: 800 } };
  }
  return {
    viewport: { width, height: 800 },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
    userAgent: ANDROID_UA,
  };
}

interface Overflow {
  scrollWidth: number;
  innerWidth: number;
  offenders: string[];
}

/** Page width and the outermost elements whose right edge is past the screen. */
export async function measureOverflow(page: Page): Promise<Overflow> {
  return page.evaluate(() => {
    const W = window.innerWidth;
    const clips = (el: Element) => {
      const o = getComputedStyle(el).overflowX;
      return o === "auto" || o === "scroll" || o === "hidden" || o === "clip";
    };
    const offenders: string[] = [];
    const seen = new Set<Element>();
    for (const el of document.querySelectorAll("body *")) {
      if (el.closest("nextjs-portal")) continue; // Next.js dev overlay
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.right <= W + 1) continue;
      // Skip elements inside a scroll box (they scroll inside it) and children of an offender.
      let p = el.parentElement;
      let inside = false;
      while (p && p !== document.body) {
        if (seen.has(p) || clips(p)) {
          inside = true;
          break;
        }
        p = p.parentElement;
      }
      if (inside) continue;
      seen.add(el);
      const cls = typeof el.className === "string" ? el.className.slice(0, 90) : "";
      const id = el.id ? `#${el.id}` : "";
      const tid = el.getAttribute("data-testid");
      offenders.push(
        `${el.tagName.toLowerCase()}${id}${tid ? `[${tid}]` : ""} right=${Math.round(r.right)} w=${Math.round(r.width)} .${cls}`,
      );
    }
    return {
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: W,
      offenders: offenders.slice(0, 8),
    };
  });
}

export async function settle(page: Page) {
  await page.waitForLoadState("networkidle").catch(() => undefined);
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(300);
}

export async function expectNoOverflow(page: Page, label: string) {
  await settle(page);
  const m = await measureOverflow(page);
  // Soft: one run lists every page that overflows, not only the first.
  expect
    .soft(
      m.scrollWidth,
      `${label}: page is ${m.scrollWidth}px wide on a ${m.innerWidth}px screen\n  ${m.offenders.join("\n  ")}`,
    )
    .toBeLessThanOrEqual(m.innerWidth);
}

/** Every open popup (menus, panels, dialogs: positioned with a z-index) lies inside the screen. */
export async function expectPopupsInside(page: Page, label: string) {
  await page.waitForTimeout(300);
  const outside = await page.evaluate(() => {
    const W = window.innerWidth;
    const bad: string[] = [];
    for (const el of document.querySelectorAll("body *")) {
      if (el.closest("nextjs-portal")) continue;
      const s = getComputedStyle(el);
      if ((s.position !== "absolute" && s.position !== "fixed") || s.zIndex === "auto") continue;
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0 || s.visibility === "hidden") continue;
      // Visually hidden (Tailwind sr-only clips it), e.g. the skip link.
      if (s.clipPath.startsWith("inset") || s.clip.startsWith("rect")) continue;
      if (r.left < -0.5 || r.right > W + 0.5) {
        bad.push(
          `${el.tagName.toLowerCase()} left=${Math.round(r.left)} right=${Math.round(r.right)} .${String((el as HTMLElement).className).slice(0, 90)}`,
        );
      }
    }
    return bad;
  });
  expect.soft(outside, `${label}: popup outside the screen`).toEqual([]);
  await expectNoOverflow(page, label);
}
