"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import { groupCandidates, type FillPerson, type GroupLine } from "@/lib/notice-fill";
import type { ReviewState } from "@/lib/notice-review";
import { useFormat, useNames, useT } from "@/providers/locale-provider";
import { ReviewCard, useCandidateDetail } from "./notice-review";

/**
 * v1.24 part 4 (SPEC.md §6.12): a GROUP card of the notice fill — "<wing>-এর সকল <designation> (N জন)"
 * with "সবাইকে যোগ করুন (N জন)". Never added automatically: the button opens a dialog with every name
 * ticked; people can be unticked before adding. The organizer, the president and anyone already in
 * the form are left out (`excludeIds`).
 */
export function GroupCard({
  group,
  state,
  excludeIds,
  onAdd,
  onDismiss,
  onUndo,
}: {
  group: GroupLine;
  state: ReviewState;
  excludeIds: readonly string[];
  /** Adds the chosen people; the card then shows "✓ যোগ হয়েছে — N জন". */
  onAdd: (people: FillPerson[]) => void;
  onDismiss: () => void;
  onUndo: () => void;
}) {
  const t = useT();
  const f = t.noticeFill;
  const names = useNames();
  const { digits } = useFormat();
  const detail = useCandidateDetail();
  const candidates = groupCandidates(group, excludeIds);
  const [open, setOpen] = useState(false);
  const [chosen, setChosen] = useState<Set<string>>(new Set());

  const label = f.groupLabel(
    group.wing ? names.of(group.wing) : null,
    group.designation ? names.of(group.designation) : null,
    digits(candidates.length),
  );
  const picked = candidates.filter((c) => chosen.has(c.id));

  return (
    <>
      <ReviewCard
        state={state}
        text={group.text}
        tag={label}
        onUndo={onUndo}
      >
        <div className="flex flex-wrap items-center gap-2" data-testid="group-card-actions">
          <Button
            variant="officer"
            size="sm"
            disabled={candidates.length === 0}
            onClick={() => {
              setChosen(new Set(candidates.map((c) => c.id)));
              setOpen(true);
            }}
          >
            {f.groupAddAll(digits(candidates.length))}
          </Button>
          <Button variant="dismiss" size="sm" onClick={onDismiss}>
            {f.dismiss}
          </Button>
          {candidates.length === 0 && (
            <span className="text-xs text-slate-600">{f.groupNone}</span>
          )}
        </div>
      </ReviewCard>

      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title={f.groupModalTitle}
        footer={
          <>
            <Button variant="secondary" onClick={() => setOpen(false)}>
              {f.cancel}
            </Button>
            <Button
              disabled={picked.length === 0}
              onClick={() => {
                onAdd(picked);
                setOpen(false);
              }}
            >
              {f.groupModalConfirm(digits(picked.length))}
            </Button>
          </>
        }
      >
        <p className="font-medium text-slate-900">{label}</p>
        <p className="mt-1 text-sm text-slate-600">{f.groupModalHint}</p>
        <ul className="mt-3 max-h-80 space-y-1 overflow-y-auto" data-testid="group-modal-list">
          {candidates.map((c) => (
            <li key={c.id}>
              <label className="flex cursor-pointer items-start gap-2 rounded-md px-2 py-1.5 text-sm hover:bg-slate-50">
                <input
                  type="checkbox"
                  className="mt-1 size-4 accent-brand-700"
                  checked={chosen.has(c.id)}
                  onChange={(e) =>
                    setChosen((prev) => {
                      const next = new Set(prev);
                      if (e.target.checked) next.add(c.id);
                      else next.delete(c.id);
                      return next;
                    })
                  }
                />
                <span>
                  <span className="block font-medium text-slate-900">{names.of(c)}</span>
                  {detail(c) && <span className="block text-xs text-slate-600">{detail(c)}</span>}
                </span>
              </label>
            </li>
          ))}
        </ul>
      </Modal>
    </>
  );
}
