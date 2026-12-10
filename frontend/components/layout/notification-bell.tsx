"use client";

import clsx from "clsx";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useRef, useState } from "react";
import { ErrorAlert } from "@/components/ui/alert";
import { Spinner } from "@/components/ui/spinner";

import { notificationsApi, queryKeys } from "@/lib/endpoints";
import type { AppNotification } from "@/lib/types";
import { useFormat, useT } from "@/providers/locale-provider";
import { BellIcon } from "./header-icons";
import { useDismiss } from "./use-dismiss";

const UNREAD_POLL_MS = 60_000;

/**
 * Bell icon with a red unread badge: one of the two header icons (SPEC.md §13.5). The count comes
 * from GET /notifications/unread-count (every 60 s and when the window gets focus). The dropdown
 * loads the latest 10 only when it is opened.
 */
export function NotificationBell() {
  const t = useT();
  const { formatDateTime, formatNumber } = useFormat();
  const [open, setOpen] = useState(false);
  const boxRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const router = useRouter();
  const queryClient = useQueryClient();
  const close = useCallback(() => setOpen(false), []);
  useDismiss(boxRef, open, close, buttonRef);

  const unread = useQuery({
    queryKey: queryKeys.unreadCount,
    queryFn: notificationsApi.unreadCount,
    refetchInterval: UNREAD_POLL_MS,
    refetchOnWindowFocus: true,
    staleTime: 0,
  });
  const latest = useQuery({
    queryKey: queryKeys.latestNotifications,
    queryFn: () => notificationsApi.latest(10),
    enabled: open,
    staleTime: 0,
  });

  const refresh = () => queryClient.invalidateQueries({ queryKey: ["notifications"] });
  const markAll = useMutation({ mutationFn: notificationsApi.markAllRead, onSuccess: refresh });
  const markOne = useMutation({ mutationFn: notificationsApi.markRead, onSuccess: refresh });

  const count = unread.data?.count ?? 0;

  function openNotification(n: AppNotification) {
    if (!n.readAt) markOne.mutate(n.id);
    // Only in-app links ("/meetings/…"); never an external address.
    if (n.link && n.link.startsWith("/") && !n.link.startsWith("//")) {
      setOpen(false);
      router.push(n.link);
    }
  }

  return (
    <div ref={boxRef} className="relative">
      <button
        ref={buttonRef}
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-haspopup="true"
        aria-label={
          count > 0 ? t.header.notificationsLabel(formatNumber(count)) : t.header.notifications
        }
        title={t.header.notifications}
        className="relative flex size-11 items-center justify-center rounded-full border border-slate-300 text-slate-700 hover:bg-slate-100 hover:text-slate-900 sm:size-10"
        data-testid="notifications-button"
      >
        <BellIcon />
        {count > 0 && (
          // Unread count: Bangla digits, "৯+" above 9, hidden when 0 (the aria-label has the number).
          <span
            aria-hidden="true"
            data-testid="notifications-badge"
            className="absolute -top-1 -right-1 flex h-6 min-w-6 items-center justify-center rounded-full bg-red-600 px-1 text-xs leading-none font-semibold text-white ring-2 ring-white"
          >
            {count > 9 ? t.header.badgeMax : formatNumber(count)}
          </span>
        )}
      </button>

      {open && (
        // v1.27: on phones the bell is not at the screen's right edge (the profile button is), so
        // a panel aligned to it was cut off on the left; there it spans the screen under the
        // header instead. From 640 px up unchanged.
        <div className="fixed inset-x-3 top-16 z-40 mt-2 overflow-hidden rounded-lg border border-slate-200 bg-white shadow-md sm:absolute sm:top-auto sm:right-0 sm:left-auto sm:w-[min(24rem,calc(100vw-1.5rem))]">
          <div className="flex items-center justify-between border-b border-slate-100 px-4 py-2.5">
            <p className="font-semibold text-slate-900">{t.header.notifications}</p>
            <button
              type="button"
              onClick={() => markAll.mutate()}
              disabled={count === 0 || markAll.isPending}
              className="rounded px-2 py-1 text-sm font-medium text-brand-700 hover:bg-brand-50 disabled:cursor-not-allowed disabled:text-slate-500 disabled:hover:bg-transparent"
            >
              {markAll.isPending ? <Spinner /> : t.header.markAllRead}
            </button>
          </div>
          <div className="max-h-[60vh] overflow-y-auto">
            {latest.isPending ? (
              <div className="flex justify-center py-6">
                <Spinner />
              </div>
            ) : latest.isError ? (
              <div className="p-3">
                <ErrorAlert error={latest.error} onRetry={() => void latest.refetch()} />
              </div>
            ) : latest.data.items.length === 0 ? (
              <p className="px-4 py-6 text-center text-sm text-slate-500">
                {t.header.noNotifications}
              </p>
            ) : (
              <ul className="divide-y divide-slate-100">
                {latest.data.items.map((n) => (
                  <li key={n.id}>
                    <button
                      type="button"
                      onClick={() => openNotification(n)}
                      className={clsx(
                        "flex w-full gap-3 px-4 py-3 text-left hover:bg-slate-50",
                        !n.readAt && "bg-brand-50/50",
                      )}
                    >
                      <span className="min-w-0">
                        <span className="block text-sm font-medium text-slate-900">
                          {!n.readAt && (
                            <span className="mr-1.5 rounded-full bg-brand-100 px-2 py-0.5 text-xs font-semibold text-brand-900 ring-1 ring-brand-200 ring-inset">
                              {t.header.unreadBadge}
                            </span>
                          )}
                          {n.title}
                        </span>
                        <span className="mt-0.5 line-clamp-2 block text-sm text-slate-600">
                          {n.body}
                        </span>
                        <span className="mt-1 block text-xs text-slate-500">
                          {formatDateTime(n.createdAt)}
                        </span>
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
          <Link
            href="/notifications"
            onClick={() => setOpen(false)}
            className="block border-t border-slate-100 px-4 py-2.5 text-center text-sm font-medium text-brand-700 hover:bg-brand-50"
          >
            {t.notificationsPage.seeAll}
          </Link>
        </div>
      )}
    </div>
  );
}
