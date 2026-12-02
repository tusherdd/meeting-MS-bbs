"use client";

import { createFormatter } from "@/lib/format";
import { requestIdOf } from "@/lib/api";
import { currentLocale } from "@/lib/i18n";
import { messagesFor } from "@/messages";
import "./globals.css";

/** Last resort when even the root layout fails: its own <html>, no providers. */
export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  // No providers here: the language comes straight from the `lang` cookie.
  const locale = currentLocale();
  const t = messagesFor(locale);
  // v1.24: only when the failed backend call carried an id (SUPER_ADMIN only).
  const requestId = requestIdOf(error);
  return (
    <html lang={locale}>
      <body className="bg-slate-50 font-sans text-slate-900">
        <main className="flex min-h-screen flex-col items-center justify-center gap-3 px-4 text-center">
          <p className="text-5xl font-bold text-red-700">{createFormatter(locale).digits(500)}</p>
          <h1 className="text-xl font-semibold">{t.errors.serverTitle}</h1>
          <p className="max-w-md text-slate-600">{t.errors.serverBody}</p>
          {error.digest && (
            <p className="text-xs text-slate-600">
              {t.errors.errorCode}: <span className="font-mono">{error.digest}</span>
            </p>
          )}
          {requestId && (
            <p className="text-xs text-slate-600" data-request-id>
              {t.common.requestId}: <span className="font-mono">{requestId}</span>
            </p>
          )}
          <div className="mt-2 flex gap-2">
            <button
              type="button"
              onClick={reset}
              className="h-10 rounded-lg bg-brand-700 px-4 font-medium text-white hover:bg-brand-800"
            >
              {t.common.retry}
            </button>
            {/* A full reload: the app's router may be broken here. */}
            <a
              href="/dashboard"
              className="inline-flex h-10 items-center rounded-lg border border-slate-300 bg-white px-4 font-medium"
            >
              {t.common.goToDashboard}
            </a>
          </div>
        </main>
      </body>
    </html>
  );
}
