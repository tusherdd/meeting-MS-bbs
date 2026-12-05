"use client";

import { useQuery } from "@tanstack/react-query";
import { AuthCard } from "@/components/auth/auth-card";
import { Alert, ErrorAlert } from "@/components/ui/alert";
import { buttonClass } from "@/components/ui/button";
import { LoadingBlock } from "@/components/ui/spinner";
import { isApiError } from "@/lib/api";
import { appApi, queryKeys } from "@/lib/endpoints";
import { useFormat, useT } from "@/providers/locale-provider";

/**
 * v1.25 part 2 (SPEC.md §15): public page /app "মোবাইল অ্যাপ" — name, version, size, download
 * button and the install steps. A 404 from the version endpoint means "not published yet".
 */
export function MobileAppDownload() {
  const t = useT();
  const f = useFormat();
  const version = useQuery({
    queryKey: queryKeys.androidVersion,
    queryFn: appApi.androidVersion,
    retry: false,
    refetchOnWindowFocus: false,
  });
  const notPublished = version.isError && isApiError(version.error) && version.error.status === 404;

  return (
    <AuthCard title={t.mobileApp.title} subtitle={t.mobileApp.subtitle}>
      {version.isPending ? (
        <LoadingBlock />
      ) : notPublished ? (
        <Alert tone="info">{t.mobileApp.notPublished}</Alert>
      ) : version.isError ? (
        <ErrorAlert error={version.error} />
      ) : (
        <div className="space-y-5">
          <dl className="divide-y divide-slate-100 rounded-lg border border-slate-200 text-sm">
            <div className="flex justify-between gap-4 px-4 py-2.5">
              <dt className="text-slate-600">{t.mobileApp.name}</dt>
              <dd className="font-medium text-slate-900">{t.mobileApp.appName}</dd>
            </div>
            <div className="flex justify-between gap-4 px-4 py-2.5">
              <dt className="text-slate-600">{t.mobileApp.version}</dt>
              <dd className="font-medium text-slate-900" data-testid="app-version">
                {f.digits(version.data.versionName)}
              </dd>
            </div>
            <div className="flex justify-between gap-4 px-4 py-2.5">
              <dt className="text-slate-600">{t.mobileApp.size}</dt>
              <dd className="font-medium text-slate-900">{f.formatFileSize(version.data.apkSize)}</dd>
            </div>
          </dl>

          {/* A plain same-origin link: the browser's own download (the file is public). */}
          <a
            href={appApi.apkUrl}
            download="bbs-meeting.apk"
            className={buttonClass("primary", "md", "w-full min-h-14 text-lg font-semibold sm:min-h-14")}
            data-testid="app-download"
          >
            {t.mobileApp.download}
          </a>

          {version.data.notes && (
            <p className="text-sm whitespace-pre-line text-slate-700">{version.data.notes}</p>
          )}

          <section>
            <h2 className="text-base font-semibold text-slate-900">{t.mobileApp.stepsTitle}</h2>
            <ol className="mt-2 list-decimal space-y-1.5 pl-5 text-sm text-slate-700">
              {t.mobileApp.steps.map((step) => (
                <li key={step}>{step}</li>
              ))}
            </ol>
            <p className="mt-3 text-sm text-slate-600">{t.mobileApp.androidOnly}</p>
          </section>
        </div>
      )}
    </AuthCard>
  );
}
