"use client";

import { useEffect } from "react";
import { Button, LinkButton } from "@/components/ui/button";
import { RequestIdLine } from "@/components/ui/request-id-line";
import { requestIdOf } from "@/lib/api";
import { useFormat, useT } from "@/providers/locale-provider";

/** 500 page: an unexpected error while rendering (the rest of the app keeps working). */
export default function ErrorPage({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  const t = useT();
  const { digits } = useFormat();
  useEffect(() => {
    // Only the message: never data from the page.
    console.error("Page error", error.digest ?? error.message);
  }, [error]);

  return (
    <main className="flex min-h-[60vh] flex-col items-center justify-center gap-3 px-4 text-center">
      <p className="text-5xl font-bold text-red-700">{digits(500)}</p>
      <h1 className="text-xl font-semibold">{t.errors.serverTitle}</h1>
      <p className="max-w-md text-slate-600">{t.errors.serverBody}</p>
      {error.digest && (
        <p className="text-xs text-slate-600">
          {t.errors.errorCode}: <span className="font-mono select-all">{error.digest}</span>
        </p>
      )}
      {/* v1.24: only when the failed backend call carried an id (SUPER_ADMIN only). */}
      <RequestIdLine requestId={requestIdOf(error)} className="text-slate-600" />
      <div className="mt-2 flex flex-wrap justify-center gap-2">
        <Button onClick={reset}>{t.common.retry}</Button>
        <LinkButton href="/dashboard" variant="secondary">
          {t.common.goToDashboard}
        </LinkButton>
      </div>
    </main>
  );
}
