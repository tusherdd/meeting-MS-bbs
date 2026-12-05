"use client";

import Link from "next/link";
import { useSyncExternalStore } from "react";
import { shouldOfferAndroidApp } from "@/lib/mobile-app";
import { useT } from "@/providers/locale-provider";

const noSubscribe = () => () => {};

/** True only in an Android browser outside the app; false on the server (no hydration mismatch). */
export function useOfferAndroidApp(): boolean {
  return useSyncExternalStore(
    noSubscribe,
    () => shouldOfferAndroidApp(navigator.userAgent),
    () => false,
  );
}

/** v1.25: small "মোবাইল অ্যাপ" link to /app (login page, user menu). Text only, no icon. */
export function MobileAppLink({
  className,
  onClick,
}: {
  className?: string;
  onClick?: () => void;
}) {
  const t = useT();
  const offer = useOfferAndroidApp();
  if (!offer) return null;
  return (
    <Link href="/app" onClick={onClick} className={className} data-testid="mobile-app-link">
      {t.mobileApp.link}
    </Link>
  );
}
