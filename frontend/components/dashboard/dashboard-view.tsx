"use client";

import clsx from "clsx";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { useMemo, useState, type KeyboardEvent } from "react";
import { ErrorAlert } from "@/components/ui/alert";
import { Button, LinkButton } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { LoadingBlock } from "@/components/ui/spinner";

import {
  DASHBOARD_FILTERS,
  DEFAULT_DASHBOARD_FILTER,
  filterMeetings,
  statusOfFilter,
  type DashboardFilter,
} from "@/lib/dashboard-filter";
import { meetingsApi, queryKeys } from "@/lib/endpoints";
import { monthRange, weekRange, yearRange, type DateRange } from "@/lib/time";
import type { MeetingSummary } from "@/lib/types";
import { useFormat, useNames, useT } from "@/providers/locale-provider";
import { useCurrentUser } from "@/providers/auth-provider";
import { ConflictWarning } from "./conflict-warning";
import { MeetingList } from "./meeting-list";
import { SummaryRow } from "./summary-row";

type Tab = "today" | "week" | "month" | "year";
const TABS: Tab[] = ["today", "week", "month", "year"];
type RangeTab = Exclude<Tab, "today">;
/**
 * Rows per page of a period list (backend maximum 100). v1.22: a year comes in smaller pages
 * with "আরও দেখুন", so even a full year opens fast.
 */
const PAGE_SIZE: Record<RangeTab, number> = { week: 100, month: 100, year: 50 };

function rangeOf(tab: Tab): DateRange | null {
  if (tab === "week") return weekRange();
  if (tab === "month") return monthRange();
  if (tab === "year") return yearRange();
  return null;
}

/**
 * Today: GET /meetings/today has no status parameter → filtered here. Week / month / year: the
 * status filter goes to the server (GET /meetings?status=…), page by page (v1.22: "আরও দেখুন").
 */
function useTabMeetings(tab: Tab, range: DateRange | null, filter: DashboardFilter) {
  const status = statusOfFilter(filter);
  const limit = tab === "today" ? PAGE_SIZE.week : PAGE_SIZE[tab];
  const today = useQuery({
    queryKey: queryKeys.meetingsToday,
    queryFn: meetingsApi.today,
    enabled: tab === "today",
    select: (list: MeetingSummary[]) => filterMeetings(list, filter),
  });
  const ranged = useInfiniteQuery({
    queryKey: [...queryKeys.meetingsRange(range?.from ?? "", range?.to ?? "", status), limit],
    queryFn: ({ pageParam }) =>
      meetingsApi.list({
        from: range!.from,
        to: range!.to,
        page: pageParam,
        limit,
        ...(status ? { status } : {}),
      }),
    initialPageParam: 1,
    getNextPageParam: (last) => (last.page < last.totalPages ? last.page + 1 : undefined),
    enabled: tab !== "today" && range !== null,
  });
  const rangedItems = useMemo(() => ranged.data?.pages.flatMap((p) => p.items), [ranged.data]);

  if (tab === "today")
    return {
      data: today.data,
      isPending: today.isPending,
      isError: today.isError,
      error: today.error,
      refetch: () => void today.refetch(),
      hasMore: false,
      loadingMore: false,
      loadMore: () => undefined,
    };
  return {
    data: rangedItems,
    isPending: ranged.isPending,
    isError: ranged.isError,
    error: ranged.error,
    refetch: () => void ranged.refetch(),
    hasMore: ranged.hasNextPage,
    loadingMore: ranged.isFetchingNextPage,
    loadMore: () => void ranged.fetchNextPage(),
  };
}

export function DashboardView() {
  const t = useT();
  const names = useNames();
  const { formatDateWithWeekday } = useFormat();
  const user = useCurrentUser();
  const [tab, setTab] = useState<Tab>("today");
  // Kept when the period tab changes.
  const [filter, setFilter] = useState<DashboardFilter>(DEFAULT_DASHBOARD_FILTER);
  const range = useMemo(() => rangeOf(tab), [tab]);

  const meetings = useTabMeetings(tab, range, filter);
  const conflicts = useQuery({
    queryKey: queryKeys.myConflicts,
    queryFn: () => meetingsApi.myConflicts(),
  });

  const conflictIds = useMemo(() => {
    const ids = new Set<string>();
    for (const c of conflicts.data ?? []) {
      if (c.status !== "PENDING") continue;
      ids.add(c.lowerMeeting.id);
      ids.add(c.higherMeeting.id);
    }
    return ids;
  }, [conflicts.data]);

  function onTabKey(e: KeyboardEvent<HTMLButtonElement>) {
    const i = TABS.indexOf(tab);
    const next =
      e.key === "ArrowRight"
        ? TABS[(i + 1) % TABS.length]
        : e.key === "ArrowLeft"
          ? TABS[(i + TABS.length - 1) % TABS.length]
          : null;
    if (next) {
      e.preventDefault();
      setTab(next);
      document.getElementById(`tab-${next}`)?.focus();
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold text-slate-900">{t.dashboard.title}</h1>
          <p className="mt-1 text-slate-600">
            {t.dashboard.greeting(names.of(user))} · {formatDateWithWeekday(new Date())}
          </p>
        </div>
        <LinkButton href="/meetings/new">{t.dashboard.newMeeting}</LinkButton>
      </div>

      {conflicts.isError ? (
        <ErrorAlert error={conflicts.error} onRetry={() => void conflicts.refetch()} />
      ) : (
        conflicts.data && <ConflictWarning conflicts={conflicts.data} />
      )}

      <SummaryRow />

      <Card>
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 px-4 pt-3 sm:px-5">
          <h2 className="pb-3 text-base font-semibold text-slate-900">{t.dashboard.meetingsOf}</h2>
          <div role="tablist" aria-label={t.dashboard.meetingsOf} className="flex gap-1">
            {TABS.map((key) => (
              <button
                key={key}
                id={`tab-${key}`}
                type="button"
                role="tab"
                aria-selected={tab === key}
                aria-controls="meetings-panel"
                tabIndex={tab === key ? 0 : -1}
                onClick={() => setTab(key)}
                onKeyDown={onTabKey}
                className={clsx(
                  "-mb-px min-h-11 border-b-2 px-3 pb-3 text-sm font-medium sm:min-h-0",
                  tab === key
                    ? "border-brand-700 text-brand-800"
                    : "border-transparent text-slate-600 hover:text-slate-900",
                )}
              >
                {t.dashboard.tabs[key]}
              </button>
            ))}
          </div>
        </div>
        <div id="meetings-panel" role="tabpanel" aria-labelledby={`tab-${tab}`}>
          <div
            role="group"
            aria-label={t.dashboard.filterLabel}
            className="flex flex-wrap gap-2 border-b border-slate-100 px-4 py-3 sm:px-5"
            data-testid="dashboard-filter"
          >
            {DASHBOARD_FILTERS.map((key) => (
              <button
                key={key}
                type="button"
                aria-pressed={filter === key}
                onClick={() => setFilter(key)}
                className={clsx(
                  "min-h-11 rounded-full border px-3 py-1.5 text-sm font-medium sm:min-h-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700",
                  filter === key
                    ? "border-brand-700 bg-brand-700 text-white"
                    : "border-slate-300 bg-white text-slate-700 hover:bg-slate-50",
                )}
              >
                {t.dashboard.filters[key]}
              </button>
            ))}
          </div>
          {meetings.isPending ? (
            <LoadingBlock />
          ) : meetings.isError || !meetings.data ? (
            <div className="p-4">
              <ErrorAlert error={meetings.error} onRetry={meetings.refetch} />
            </div>
          ) : meetings.data.length === 0 ? (
            <EmptyState
              title={
                {
                  today: t.dashboard.emptyToday,
                  week: t.dashboard.emptyWeek,
                  month: t.dashboard.emptyMonth,
                  year: t.dashboard.emptyYear,
                }[tab]
              }
              action={
                <LinkButton href="/meetings/new" variant="secondary" size="sm">
                  {t.dashboard.newMeeting}
                </LinkButton>
              }
            />
          ) : (
            <>
              <MeetingList
                meetings={meetings.data}
                conflictIds={conflictIds}
                showDate={tab !== "today"}
              />
              {meetings.hasMore && (
                <div className="border-t border-slate-100 px-4 py-3 sm:px-5">
                  <Button
                    variant="secondary"
                    size="sm"
                    className="w-full"
                    onClick={meetings.loadMore}
                    loading={meetings.loadingMore}
                  >
                    {t.dashboard.loadMore}
                  </Button>
                </div>
              )}
            </>
          )}
        </div>
      </Card>
    </div>
  );
}
