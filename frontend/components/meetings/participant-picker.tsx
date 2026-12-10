"use client";

import clsx from "clsx";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { ErrorAlert } from "@/components/ui/alert";
import { Avatar } from "@/components/ui/avatar";
import { Button, dismissChipClass } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Modal } from "@/components/ui/modal";
import { Select } from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";

import { designationsApi, peopleApi, queryKeys } from "@/lib/endpoints";
import { directoryDetail, groupCandidates, groupLabel, hasGroupFilter } from "@/lib/group-add";
import { useDebouncedValue } from "@/lib/hooks/use-debounced-value";
import { useFormat, useLocale, useNames, useT } from "@/providers/locale-provider";
import { fromDirectory, groupByWing, type SelectedPerson } from "./people";

const PAGE = 20;
export const MAX_PEOPLE = 200;

interface Props {
  selected: SelectedPerson[];
  onChange: (people: SelectedPerson[]) => void;
  /** The organizer is always in the meeting and is not offered here. */
  organizerId: string;
  /** Officers that clash (red conflict panel): their chips are highlighted. */
  clashingIds: ReadonlySet<string>;
}

/**
 * Search the officer directory (GET /users/directory) by name, wing and designation (v1.20:
 * designation incl. additional charges) and add people as chips grouped by wing, or add everyone
 * of the current wing + designation filters after a confirmation that shows how many people it is.
 */
export function ParticipantPicker({ selected, onChange, organizerId, clashingIds }: Props) {
  const t = useT();
  const names = useNames();
  const { locale } = useLocale();
  const { formatNumber } = useFormat();
  const [search, setSearch] = useState("");
  const [wingId, setWingId] = useState("");
  const [designationId, setDesignationId] = useState("");
  const [limit, setLimit] = useState(PAGE);
  const [allModal, setAllModal] = useState(false);
  const q = useDebouncedValue(search.trim(), 300);

  const selectedIds = useMemo(() => new Set(selected.map((p) => p.id)), [selected]);

  const wings = useQuery({
    queryKey: queryKeys.wings,
    queryFn: peopleApi.wings,
    staleTime: 5 * 60_000,
  });
  const designations = useQuery({
    queryKey: queryKeys.designations(true),
    queryFn: () => designationsApi.list(true),
    staleTime: 5 * 60_000,
  });
  const directoryQuery = {
    q: q || undefined,
    wingId: wingId || undefined,
    designationId: designationId || undefined,
    page: 1,
    limit,
  };
  const results = useQuery({
    queryKey: queryKeys.directory(directoryQuery),
    queryFn: ({ signal }) => peopleApi.directory(directoryQuery, signal),
    placeholderData: keepPreviousData,
  });

  // "Add everyone in this list": every match of the wing + designation filters (not the name search).
  const groupActive = hasGroupFilter({ wingId, designationId });
  const group = useQuery({
    queryKey: queryKeys.directoryGroup(wingId, designationId),
    queryFn: ({ signal }) =>
      peopleApi.groupMembers(
        { wingId: wingId || undefined, designationId: designationId || undefined },
        signal,
      ),
    enabled: groupActive,
  });
  const toAdd = useMemo(
    () => groupCandidates(group.data ?? [], organizerId, selectedIds),
    [group.data, organizerId, selectedIds],
  );
  const groupName = groupLabel(
    names.maybe(designations.data?.find((d) => d.id === designationId)),
    names.maybe(wings.data?.find((w) => w.id === wingId)),
  );
  const full = selected.length >= MAX_PEOPLE;

  function add(person: SelectedPerson) {
    if (person.id === organizerId || selectedIds.has(person.id) || full) return;
    onChange([...selected, person]);
  }

  function remove(id: string) {
    onChange(selected.filter((p) => p.id !== id));
  }

  /** Everyone of the current wing + designation filters, up to the people limit. */
  function addAll() {
    const next = [...selected];
    const ids = new Set(selectedIds);
    for (const m of toAdd) {
      // Only officers with a designation can attend (the super admin account has none).
      if (m.id === organizerId || ids.has(m.id) || !m.designation) continue;
      if (next.length >= MAX_PEOPLE) break;
      next.push(fromDirectory(m));
      ids.add(m.id);
    }
    onChange(next);
    setAllModal(false);
  }

  return (
    <div className="space-y-4">
      {/* Selected people */}
      <div>
        <p className="text-sm text-slate-600" aria-live="polite">
          {t.picker.selected(formatNumber(selected.length))}
        </p>
        {selected.length === 0 ? (
          <p className="mt-1 text-sm text-slate-500">{t.picker.noneSelected}</p>
        ) : (
          <div className="mt-2 space-y-3" data-testid="selected-people">
            {groupByWing(selected, t.picker.noWing, names, locale).map((group) => (
              <div key={group.wing}>
                <p className="text-xs font-semibold text-slate-500">{group.wing}</p>
                <ul className="mt-1 flex flex-wrap gap-2">
                  {group.people.map((p) => {
                    const clash = clashingIds.has(p.id);
                    return (
                      <li
                        key={p.id}
                        data-clash={clash || undefined}
                        className={clsx(
                          "flex items-center gap-1.5 rounded-full py-1 pr-1 pl-3 text-sm ring-1",
                          clash
                            ? "bg-red-50 text-red-900 ring-2 ring-red-500"
                            : "bg-slate-50 text-slate-800 ring-slate-200",
                        )}
                      >
                        <span>
                          {names.of(p)}
                          {p.designation && (
                            <span className="text-slate-500">, {names.of(p.designation)}</span>
                          )}
                          {clash && (
                            <span className="ml-1 font-semibold">({t.picker.clashing})</span>
                          )}
                        </span>
                        <button
                          type="button"
                          onClick={() => remove(p.id)}
                          aria-label={t.picker.remove(names.of(p))}
                          className={dismissChipClass}
                        >
                          {t.picker.removeShort}
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </div>
            ))}
          </div>
        )}
        {full && <p className="mt-2 text-sm text-red-700">{t.meetingForm.tooManyPeople}</p>}
      </div>

      {/* Search */}
      <div className="rounded-lg border border-slate-200 p-3">
        {/* v1.27: one column on phones, and also at 1024-1279 px, where the form's side column
            leaves about 300 px here and the two 12rem selects stuck out of the card. */}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-[1fr_12rem_12rem] lg:grid-cols-1 xl:grid-cols-[1fr_12rem_12rem]">
          <Input
            id="people-search"
            label={t.picker.search}
            placeholder={t.picker.searchPlaceholder}
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setLimit(PAGE);
            }}
            autoComplete="off"
          />
          <Select
            id="people-wing"
            label={t.picker.wing}
            value={wingId}
            onChange={(e) => {
              setWingId(e.target.value);
              setLimit(PAGE);
            }}
            placeholder={t.picker.allWings}
            options={(wings.data ?? []).map((w) => ({ value: w.id, label: names.of(w) }))}
          />
          <Select
            id="people-designation"
            label={t.picker.designation}
            value={designationId}
            onChange={(e) => {
              setDesignationId(e.target.value);
              setLimit(PAGE);
            }}
            placeholder={t.picker.allDesignations}
            options={(designations.data ?? []).map((d) => ({ value: d.id, label: names.of(d) }))}
          />
        </div>
        {groupActive &&
          (group.isError ? (
            <ErrorAlert error={group.error} onRetry={() => void group.refetch()} className="mt-3" />
          ) : (
            <Button
              variant="officer"
              size="sm"
              className="mt-3"
              onClick={() => setAllModal(true)}
              disabled={full || group.isPending || toAdd.length === 0}
            >
              {group.isPending
                ? t.picker.countingWing
                : t.picker.addAll(formatNumber(toAdd.length))}
            </Button>
          ))}

        <div className="mt-3" aria-busy={results.isFetching}>
          {results.isPending ? (
            <div className="flex justify-center py-4 text-brand-700">
              <Spinner />
            </div>
          ) : results.isError ? (
            <ErrorAlert error={results.error} onRetry={() => void results.refetch()} />
          ) : results.data.items.length === 0 ? (
            <p className="py-3 text-center text-sm text-slate-500">{t.picker.noResults}</p>
          ) : (
            <>
              <ul
                className="max-h-72 divide-y divide-slate-100 overflow-y-auto"
                data-testid="people-results"
              >
                {results.data.items
                  .filter((e) => e.id !== organizerId)
                  .map((e) => {
                    const isAdded = selectedIds.has(e.id);
                    return (
                      <li key={e.id} className="flex items-center gap-3 py-2">
                        <Avatar photoPath={e.photoPath} />
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-sm font-medium text-slate-900">
                            {names.of(e)}
                          </p>
                          <p className="truncate text-xs text-slate-500">
                            {directoryDetail(e, names, t.profile.chargeSuffix)}
                          </p>
                        </div>
                        <Button
                          variant={isAdded ? "ghost" : "officer"}
                          size="sm"
                          disabled={isAdded || full || !e.designation}
                          onClick={() => add(fromDirectory(e))}
                          aria-label={`${names.of(e)}: ${isAdded ? t.picker.added : t.picker.add}`}
                        >
                          {isAdded ? t.picker.added : t.picker.add}
                        </Button>
                      </li>
                    );
                  })}
              </ul>
              {results.data.total > results.data.items.length && limit < 100 && (
                <Button
                  variant="ghost"
                  size="sm"
                  className="mt-2 w-full"
                  onClick={() => setLimit((l) => Math.min(l + PAGE, 100))}
                >
                  {t.picker.more}
                </Button>
              )}
            </>
          )}
        </div>
      </div>

      <Modal
        open={allModal}
        onClose={() => setAllModal(false)}
        title={t.picker.addAllTitle}
        footer={
          <>
            <Button variant="secondary" onClick={() => setAllModal(false)}>
              {t.common.cancel}
            </Button>
            <Button onClick={addAll} disabled={toAdd.length === 0 || full}>
              {t.picker.addAllConfirm}
            </Button>
          </>
        }
      >
        <p>{t.picker.addAllBody(groupName, formatNumber(toAdd.length))}</p>
      </Modal>
    </div>
  );
}
