"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { ErrorAlert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardBody } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { LoadingBlock } from "@/components/ui/spinner";
import { useToast } from "@/components/ui/toast";
import { adminApi, queryKeys } from "@/lib/endpoints";
import { parseWhole } from "@/lib/storage";
import type { AppSettings, StoragePreview } from "@/lib/types";
import { useFormat, useT } from "@/providers/locale-provider";

/**
 * v1.23 part 1 (SPEC.md §6.14): the "ফাইল সংরক্ষণ" / "File storage" section of /admin/settings —
 * current usage (used / limit, file count, a simple bar), the three settings and "Preview", which
 * asks the server what the next nightly run WOULD remove (nothing is deleted).
 */
export function StorageSettings({ settings }: { settings: AppSettings }) {
  const t = useT();
  const s = t.admin.settings.storage;
  const { formatGb, formatNumber } = useFormat();
  const toast = useToast();
  const queryClient = useQueryClient();

  const [limit, setLimit] = useState(String(settings.storageLimitGb));
  const [warning, setWarning] = useState(String(settings.storageWarningPercent));
  const [cleanup, setCleanup] = useState(settings.storageCleanupEnabled);
  const [touched, setTouched] = useState(false);
  const [preview, setPreview] = useState<StoragePreview | null>(null);

  const usage = useQuery({ queryKey: queryKeys.adminStorage, queryFn: adminApi.storageUsage });

  const limitValue = parseWhole(limit, 1, 10000);
  const warningValue = parseWhole(warning, 1, 100);
  const changed =
    limitValue !== settings.storageLimitGb ||
    warningValue !== settings.storageWarningPercent ||
    cleanup !== settings.storageCleanupEnabled;

  const save = useMutation({
    mutationFn: () =>
      adminApi.updateSettings({
        storageLimitGb: limitValue!,
        storageWarningPercent: warningValue!,
        storageCleanupEnabled: cleanup,
      }),
    onSuccess: (data) => {
      queryClient.setQueryData(queryKeys.adminSettings, data);
      void queryClient.invalidateQueries({ queryKey: queryKeys.adminStorage });
      setPreview(null);
      setTouched(false);
      toast.show(t.admin.settings.saved);
    },
  });

  const runPreview = useMutation({
    mutationFn: adminApi.storagePreview,
    onSuccess: (data) => setPreview(data),
  });

  const percent = usage.data ? Math.min(100, usage.data.usedPercent) : 0;
  const over = usage.data ? usage.data.usedBytes > usage.data.limitBytes : false;

  return (
    <Card>
      <CardBody>
        <section
          aria-labelledby="storage-title"
          className="space-y-4"
          data-testid="storage-settings"
        >
          <div>
            <h2 id="storage-title" className="text-base font-semibold text-slate-900">
              {s.title}
            </h2>
            <p className="mt-1 text-sm text-slate-600">{s.intro}</p>
          </div>

          {usage.isPending ? (
            <LoadingBlock />
          ) : usage.isError ? (
            <ErrorAlert error={usage.error} onRetry={() => void usage.refetch()} />
          ) : (
            <div className="space-y-2" data-testid="storage-usage">
              <p className="text-sm text-slate-800">
                <span className="font-medium">{s.usageLabel}: </span>
                {s.usage(formatGb(usage.data.usedBytes), formatGb(usage.data.limitBytes))}
                {" · "}
                {s.percent(formatNumber(usage.data.usedPercent, 1))}
                {" · "}
                {s.fileCount(formatNumber(usage.data.fileCount, 0))}
              </p>
              <div
                className="h-3 w-full overflow-hidden rounded-full bg-slate-200"
                aria-hidden="true"
              >
                <div
                  className={over ? "h-full bg-red-700" : "h-full bg-brand-700"}
                  style={{ width: `${percent}%` }}
                  data-testid="storage-bar"
                />
              </div>
            </div>
          )}

          <form
            className="space-y-4"
            noValidate
            onSubmit={(e) => {
              e.preventDefault();
              setTouched(true);
              if (limitValue !== null && warningValue !== null && changed) save.mutate();
            }}
          >
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Input
                id="storage-limit"
                label={s.limitGb}
                inputMode="numeric"
                value={limit}
                onChange={(e) => setLimit(e.target.value)}
                hint={s.limitHint}
                error={touched && limitValue === null ? s.invalidLimit : undefined}
                disabled={save.isPending}
              />
              <Input
                id="storage-warning"
                label={s.warningPercent}
                inputMode="numeric"
                value={warning}
                onChange={(e) => setWarning(e.target.value)}
                hint={s.warningHint}
                error={touched && warningValue === null ? s.invalidWarning : undefined}
                disabled={save.isPending}
              />
            </div>
            <div>
              <label className="flex items-start gap-2 text-sm text-slate-800">
                <input
                  type="checkbox"
                  className="mt-0.5 size-4 accent-brand-700"
                  checked={cleanup}
                  disabled={save.isPending}
                  aria-describedby="storage-cleanup-hint"
                  onChange={(e) => setCleanup(e.target.checked)}
                />
                <span>{s.cleanup}</span>
              </label>
              <p id="storage-cleanup-hint" className="mt-1 ml-6 text-sm text-slate-600">
                {s.cleanupHint}
              </p>
            </div>
            {save.isError && <ErrorAlert error={save.error} />}
            <div className="flex flex-wrap gap-3">
              <Button type="submit" loading={save.isPending} disabled={!changed}>
                {t.common.save}
              </Button>
              <Button
                type="button"
                variant="secondary"
                loading={runPreview.isPending}
                onClick={() => runPreview.mutate()}
              >
                {s.preview}
              </Button>
            </div>
          </form>

          {runPreview.isError && <ErrorAlert error={runPreview.error} />}
          {preview && (
            <div
              role="status"
              className="space-y-1 text-sm text-slate-800"
              data-testid="storage-preview"
            >
              <p>
                {!preview.cleanupEnabled
                  ? s.previewOff
                  : preview.fileCount === 0
                    ? s.previewNothing
                    : s.previewResult(formatNumber(preview.fileCount, 0), formatGb(preview.bytes))}
              </p>
              {preview.cleanupEnabled && preview.stillOverLimit && <p>{s.previewStillOver}</p>}
            </div>
          )}
        </section>
      </CardBody>
    </Card>
  );
}
