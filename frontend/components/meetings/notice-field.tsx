"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import clsx from "clsx";
import { type ReactNode, useId, useRef, useState, useSyncExternalStore } from "react";
import { ErrorAlert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { ConfirmModal } from "@/components/ui/confirm-modal";
import { FieldLabel } from "@/components/ui/field";
import { useToast } from "@/components/ui/toast";
import { noticesApi } from "@/lib/endpoints";
import { invalidateMeetingData } from "@/lib/invalidate";
import { shrinkImage } from "@/lib/image-shrink";
import { noticeFileAction } from "@/lib/notice-file";
import { canScanInApp, scanNoticeInApp } from "@/lib/scan-bridge";
import type { NoticeFile } from "@/lib/types";
import { useFormat, useT } from "@/providers/locale-provider";

/**
 * What the browser may offer in the file dialog (the backend decides by the bytes).
 * v1.22: PDF, JPG, PNG only (no DOCX).
 */
export const NOTICE_ACCEPT = ".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png";

const inputClass =
  "block w-full min-w-0 text-sm text-slate-800 file:mr-3 file:rounded-md file:border file:border-slate-300 file:bg-white file:px-3 file:py-2 file:text-sm file:font-medium file:text-slate-800 hover:file:bg-slate-50";

/**
 * The "সভার নোটিশ" / "Meeting notice" field of the meeting form (v1.13, SPEC.md §6.8, §13.6).
 * Shown only to the organizer. Optional, but the label never says so.
 * - create (`meetingId` undefined): the chosen file is handed to the form, which uploads it right
 *   after the meeting is saved;
 * - edit: the current file with Replace and Remove; Replace / a first upload is sent at once, Remove
 *   asks for confirmation. Both are separate from "Save Changes".
 * v1.21 part 3: `onFileChosen` reports every valid chosen file (both modes) for "নোটিশ থেকে পূরণ
 * করুন"; `children` (the fill button and its summary) are shown right under the file input.
 * v1.27 part B: a JPG / PNG over 5 MB is made smaller in the browser first (lib/image-shrink.ts);
 * inside the Android app (1.2.0+) "ক্যামেরা দিয়ে স্ক্যান করুন" next to the file input scans the
 * paper notice (lib/scan-bridge.ts). Both files then take exactly the path of a chosen file.
 */
const noSubscribe = () => () => {};

/** True only inside the Android app with the scanner (1.2.0+); false on the server. */
function useCanScan(): boolean {
  return useSyncExternalStore(
    noSubscribe,
    () => canScanInApp(navigator.userAgent),
    () => false,
  );
}

/** Shows [file] in the file input (the native "Choose File" text), where the browser allows it. */
function showInInput(input: HTMLInputElement | null, file: File) {
  if (!input) return;
  try {
    const transfer = new DataTransfer();
    transfer.items.add(file);
    input.files = transfer.files;
  } catch {
    // Older browsers: the input keeps its text; the form still uses the right file.
  }
}

export function NoticeField({
  meetingId,
  current,
  onSelect,
  onFileChosen,
  children,
}: {
  meetingId?: string;
  current?: NoticeFile | null;
  /** create mode: the file to upload after saving (null = none / invalid). */
  onSelect?: (file: File | null) => void;
  /** v1.21: the last valid file chosen in this form (create and edit), null = none / invalid. */
  onFileChosen?: (file: File | null) => void;
  children?: ReactNode;
}) {
  const t = useT();
  const { formatFileSize } = useFormat();
  const toast = useToast();
  const queryClient = useQueryClient();
  const inputId = useId();
  const hintId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [replacing, setReplacing] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const canScan = useCanScan();
  const [shrinking, setShrinking] = useState(false);
  const [scanning, setScanning] = useState(false);
  /** Only the newest choice counts (a slow shrink must not overwrite a later file). */
  const choice = useRef(0);

  const upload = useMutation({
    mutationFn: (file: File) => noticesApi.upload(meetingId!, file),
    onSuccess: async () => {
      setReplacing(false);
      if (inputRef.current) inputRef.current.value = "";
      await invalidateMeetingData(queryClient);
      toast.show(t.notice.uploaded);
    },
  });
  const remove = useMutation({
    mutationFn: () => noticesApi.remove(meetingId!),
    onSuccess: async () => {
      setConfirmRemove(false);
      await invalidateMeetingData(queryClient);
      toast.show(t.notice.removed);
    },
  });

  /** The file the field works with (after the shrink); null = none / invalid. */
  function accept(file: File | null, problemText: string | null) {
    setProblem(problemText);
    onFileChosen?.(file);
    if (!meetingId) {
      onSelect?.(file);
      return;
    }
    if (file) upload.mutate(file);
  }

  async function onChange(picked: File | undefined, fromScan = false) {
    upload.reset();
    const id = ++choice.current;
    setShrinking(false);
    if (!picked) {
      accept(null, null);
      return;
    }
    const action = noticeFileAction(picked);
    if (action === "type" || action === "size") {
      accept(null, action === "type" ? t.notice.badType : t.notice.tooLarge);
      return;
    }
    let file = picked;
    if (action === "shrink") {
      setProblem(null);
      setShrinking(true);
      const smaller = await shrinkImage(picked);
      if (id !== choice.current) return;
      setShrinking(false);
      if (!smaller) {
        accept(null, t.notice.tooLarge);
        return;
      }
      file = smaller;
    }
    if (fromScan || file !== picked) showInInput(inputRef.current, file);
    accept(file, null);
  }

  async function scan() {
    setScanning(true);
    try {
      const outcome = await scanNoticeInApp();
      if (outcome.kind === "file") await onChange(outcome.file, true);
      else if (outcome.kind === "failed") setProblem(t.notice.scanFailed);
    } finally {
      setScanning(false);
    }
  }

  const showInput = !meetingId || !current || replacing;

  return (
    <div data-testid="notice-field">
      <FieldLabel htmlFor={inputId}>{t.notice.label}</FieldLabel>
      <p id={hintId} className="mt-1 text-sm text-slate-600">
        {t.notice.hint}
      </p>

      {meetingId && current && (
        <div className="mt-2 flex flex-wrap items-center gap-2 text-sm text-slate-800">
          <span>
            {t.notice.current} <span className="font-medium">{current.originalName}</span> (
            {formatFileSize(current.size)})
          </span>
          {!replacing && (
            <Button type="button" variant="secondary" size="sm" onClick={() => setReplacing(true)}>
              {t.notice.replace}
            </Button>
          )}
          <Button
            type="button"
            variant="secondary"
            size="sm"
            className="text-red-700"
            onClick={() => setConfirmRemove(true)}
          >
            {t.notice.remove}
          </Button>
        </div>
      )}

      {showInput && (
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <input
            ref={inputRef}
            id={inputId}
            type="file"
            accept={NOTICE_ACCEPT}
            aria-describedby={hintId}
            disabled={upload.isPending || shrinking || scanning}
            onChange={(e) => void onChange(e.target.files?.[0])}
            className={clsx(inputClass, canScan && "basis-56 flex-1")}
          />
          {canScan && (
            <Button
              type="button"
              variant="secondary"
              size="sm"
              data-testid="notice-scan"
              disabled={upload.isPending || shrinking}
              loading={scanning}
              loadingText={t.notice.scanning}
              onClick={() => void scan()}
            >
              {t.notice.scan}
            </Button>
          )}
        </div>
      )}
      {shrinking && (
        <p role="status" className="mt-1 text-sm text-slate-600">
          {t.notice.shrinking}
        </p>
      )}
      {upload.isPending && (
        <p role="status" className="mt-1 text-sm text-slate-600">
          {t.notice.uploading}
        </p>
      )}
      {problem && (
        <p role="alert" className="mt-1 text-sm text-red-700">
          {problem}
        </p>
      )}
      {upload.isError && (
        <div className="mt-2">
          <ErrorAlert error={upload.error} />
        </div>
      )}
      {children}

      {meetingId && current && (
        <ConfirmModal
          open={confirmRemove}
          onClose={() => {
            setConfirmRemove(false);
            remove.reset();
          }}
          onConfirm={() => remove.mutate()}
          title={t.notice.removeTitle}
          confirmLabel={t.notice.remove}
          busy={remove.isPending}
          error={remove.isError ? remove.error : undefined}
          danger
        >
          <p>{t.notice.removeBody(current.originalName)}</p>
        </ConfirmModal>
      )}
    </div>
  );
}
