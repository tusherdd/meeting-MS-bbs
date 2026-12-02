"use client";

import clsx from "clsx";
import { useT } from "@/providers/locale-provider";

/**
 * v1.24 (SPEC.md §9.15): "অনুরোধ নম্বর: …" / "Request ID: …". Rendered only when the backend
 * sent an id — it does so only for a SUPER_ADMIN — so everybody else never sees this line.
 */
export function RequestIdLine({
  requestId,
  className,
}: {
  requestId: string | undefined;
  className?: string;
}) {
  const t = useT();
  if (!requestId) return null;
  return (
    <p className={clsx("mt-1 text-xs", className)} data-request-id>
      {t.common.requestId}: <span className="font-mono select-all">{requestId}</span>
    </p>
  );
}
