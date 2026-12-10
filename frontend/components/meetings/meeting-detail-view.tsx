"use client";

import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import type { ReactNode } from "react";
import { ConflictBadge, RoleBadge, StatusBadge } from "@/components/dashboard/meeting-badges";
import { FileViewButton, type ViewerFile } from "@/components/files/file-viewer-panel";
import { ErrorAlert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { LinkButton } from "@/components/ui/button";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { LoadingBlock } from "@/components/ui/spinner";
import { isApiError } from "@/lib/api";
import { attachmentsApi, decisionsApi, meetingsApi, noticesApi, queryKeys } from "@/lib/endpoints";

import type { MeetingConflict, MeetingDetail } from "@/lib/types";
import { useFormat, useNames, useT } from "@/providers/locale-provider";
import { MeetingActions } from "./meeting-actions";
import type { NameHelpers, Named } from "@/lib/display-name";

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-1 gap-1 py-2.5 sm:grid-cols-[10rem_1fr]">
      <dt className="text-sm text-slate-500">{label}</dt>
      <dd className="text-slate-900">{children}</dd>
    </div>
  );
}

function personLine(p: Named & { designation: Named | null }, names: NameHelpers): string {
  return p.designation ? `${names.of(p)}, ${names.of(p.designation)}` : names.of(p);
}

/** Shown for 404: the meeting does not exist or I am not one of its people. */
export function MeetingNotFound() {
  const t = useT();
  return (
    <Card className="flex flex-col items-center gap-3 px-6 py-14 text-center">
      <h1 className="text-xl font-semibold text-slate-900">{t.meetingDetail.notFound}</h1>
      <p className="text-slate-600">{t.meetingDetail.notFoundBody}</p>
      <LinkButton href="/meetings" variant="secondary">
        {t.meetingDetail.backToList}
      </LinkButton>
    </Card>
  );
}

function ConflictList({ title, items }: { title: string; items: MeetingConflict[] }) {
  const t = useT();
  const names = useNames();
  const { formatDateTime } = useFormat();
  if (items.length === 0) return null;
  return (
    <div>
      <h3 className="text-sm font-semibold text-slate-700">{title}</h3>
      <ul className="mt-2 space-y-2">
        {items.map((c) => (
          <li key={c.id} className="rounded-lg border border-slate-200 px-3 py-2 text-sm">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <Link
                href={`/meetings/${c.otherMeeting.id}`}
                className="font-medium text-slate-900 hover:underline"
              >
                {c.otherMeeting.titleHidden ? t.meeting.hiddenTitle : c.otherMeeting.title}
              </Link>
              <Badge tone={c.status === "PENDING" ? "red" : "neutral"}>
                {t.meetingDetail.conflictStatus[c.status]}
              </Badge>
            </div>
            <p className="text-slate-600">
              {formatDateTime(c.otherMeeting.startAt)}
              {` · ${names.organizerFrom(
                c.otherMeeting.organizerWing,
                c.otherMeeting.organizerWingEn,
                c.otherMeeting.organizerDesignation,
                c.otherMeeting.organizerDesignationEn,
              )}`}
            </p>
            <p className="text-slate-600">
              {t.meetingDetail.sharedOfficer} {names.of(c.officer)}
            </p>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** One file of a detail-page file list: its name, then View (panel) or Download (DOCX). */
/** v1.23 (SPEC.md §6.14): the muted text instead of View / Download for a removed file. */
function RemovedText() {
  const t = useT();
  return (
    <span className="text-sm text-slate-600" data-testid="file-removed">
      {t.fileViewer.removedForStorage}
    </span>
  );
}

function FileLine({
  label,
  fileName,
  file,
  headerLink,
  removed = false,
}: {
  label: string;
  fileName?: string;
  file: ViewerFile;
  headerLink?: { href: string; label: string };
  /** v1.23: removed by the storage cleanup → text only, no View / Download. */
  removed?: boolean;
}) {
  const t = useT();
  return (
    <li className="flex flex-wrap items-center gap-2">
      <span className="min-w-0 break-words">
        <span className="font-medium">{label}</span>
        {fileName && <span className="block text-sm break-all text-slate-600">{fileName}</span>}
      </span>
      {removed ? (
        <RemovedText />
      ) : (
        <FileViewButton
          file={file}
          viewLabel={t.fileViewer.view}
          downloadLabel={t.fileViewer.download}
          headerLink={headerLink}
        />
      )}
    </li>
  );
}

/**
 * v1.17 part 2 (SPEC.md §6.11, §13.22): under the notice, the other attachments (by name) and the
 * minutes files. Each list is loaded separately and only shown when the backend lets me see it
 * (403 → hidden) and it is not empty.
 */
function MeetingFiles({
  meetingId,
  minutesRequired,
}: {
  meetingId: string;
  minutesRequired: boolean;
}) {
  const t = useT();
  const attachments = useQuery({
    queryKey: queryKeys.attachments(meetingId),
    queryFn: () => attachmentsApi.list(meetingId),
  });
  const minutes = useQuery({
    queryKey: queryKeys.decision(meetingId),
    queryFn: () => decisionsApi.detail(meetingId),
  });
  const attachmentItems = attachments.data?.items ?? [];
  const minuteFiles = minutes.data?.files ?? [];
  // v1.17: those who may upload or delete minutes get "ফাইল যোগ / মুছুন" in the panel header.
  const manageLink =
    minutes.data && (minutes.data.canUpload || minuteFiles.some((f) => f.canDelete))
      ? { href: `/meetings/${meetingId}/decision`, label: t.fileViewer.manageMinutes }
      : undefined;
  return (
    <>
      {attachmentItems.length > 0 && (
        <Row label={t.attachments.label}>
          <ul className="space-y-2" data-testid="meeting-attachments">
            {attachmentItems.map((a) => (
              <FileLine
                key={a.id}
                label={a.name}
                removed={a.removed}
                file={{
                  id: a.id,
                  name: a.originalName,
                  mime: a.mime,
                  load: () => attachmentsApi.download(meetingId, a.id),
                }}
              />
            ))}
          </ul>
        </Row>
      )}
      {/* v1.19: minutes not required and none uploaded → one muted line (only for those who see minutes). */}
      {minutes.data && minuteFiles.length === 0 && !minutesRequired && (
        <Row label={t.decisions.title}>
          <p className="text-sm text-slate-600" data-testid="minutes-not-required">
            {t.decisions.notRequired}
          </p>
        </Row>
      )}
      {minuteFiles.length > 0 && (
        <Row label={t.decisions.title}>
          <ul className="space-y-2" data-testid="meeting-minutes">
            {minuteFiles.map((f) => (
              <FileLine
                key={f.id}
                label={f.originalName}
                removed={f.removed}
                file={{
                  id: f.id,
                  name: f.originalName,
                  mime: f.mime,
                  load: () => decisionsApi.download(meetingId, f.id),
                }}
                headerLink={manageLink}
              />
            ))}
          </ul>
        </Row>
      )}
    </>
  );
}

function Detail({ meeting }: { meeting: MeetingDetail }) {
  const t = useT();
  const names = useNames();
  const { formatDateWithWeekday, formatNumber, formatTimeRange } = useFormat();
  const overrides = meeting.conflicts.filter((c) => c.relation === "HIGHER");
  const overriddenBy = meeting.conflicts.filter((c) => c.relation === "LOWER");
  const hasPending = meeting.conflicts.some((c) => c.status === "PENDING");
  const guestChair = meeting.guests.find((g) => g.isChair);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <StatusBadge status={meeting.status} />
            <RoleBadge role={meeting.myRole} />
            {hasPending && <ConflictBadge />}
          </div>
          <h1 className="mt-2 text-2xl font-semibold break-words text-slate-900">
            {meeting.title}
          </h1>
        </div>
        <MeetingActions meeting={meeting} />
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_22rem]">
        <div className="space-y-6">
          <Card>
            <CardBody>
              <dl className="divide-y divide-slate-100">
                <Row label={t.meetingDetail.when}>
                  {formatDateWithWeekday(meeting.startAt)}
                  <br />
                  <span className="font-medium text-brand-800">
                    {formatTimeRange(meeting.startAt, meeting.endAt)}
                  </span>
                </Row>
                <Row label={t.meetingDetail.room}>{meeting.room ?? t.meeting.noRoom}</Row>
                <Row label={t.meetingDetail.link}>
                  {meeting.onlineLink ? (
                    <a
                      href={meeting.onlineLink}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="break-all text-brand-700 underline"
                    >
                      {meeting.onlineLink}
                    </a>
                  ) : (
                    "—"
                  )}
                </Row>
                {/* v1.9: the organizer is shown as their wing (no wing → designation). */}
                <Row label={t.meetingDetail.organizer}>{names.organizer(meeting.organizer)}</Row>
                <Row label={t.meetingDetail.chair}>
                  {meeting.chair
                    ? personLine(meeting.chair, names)
                    : guestChair
                      ? `${[guestChair.name, guestChair.designation].filter(Boolean).join(", ")} (${t.meetingDetail.guestTag})`
                      : "—"}
                </Row>
                {meeting.cancelReason && (
                  <Row label={t.meetingDetail.cancelReason}>{meeting.cancelReason}</Row>
                )}
                {/* v1.17 (SPEC.md §13.22): the uploaded notice — View (panel) or Download (DOCX). */}
                {meeting.notice && (
                  <Row label={t.notice.label}>
                    <div className="flex flex-wrap items-center gap-2" data-testid="meeting-notice">
                      <span className="break-all">{meeting.notice.originalName}</span>
                      {/* v1.23: removed by the storage cleanup → text only. */}
                      {meeting.notice.removed ? (
                        <RemovedText />
                      ) : (
                        <FileViewButton
                          file={{
                            id: "notice",
                            name: meeting.notice.originalName,
                            mime: meeting.notice.mime,
                            load: () => noticesApi.download(meeting.id),
                          }}
                          viewLabel={t.fileViewer.view}
                          downloadLabel={t.fileViewer.download}
                        />
                      )}
                    </div>
                  </Row>
                )}
                <MeetingFiles meetingId={meeting.id} minutesRequired={meeting.minutesRequired} />
              </dl>
            </CardBody>
          </Card>

          <Card>
            <CardHeader title={t.meetingDetail.agenda} />
            <CardBody>
              {meeting.agenda ? (
                <p className="whitespace-pre-wrap text-slate-800">{meeting.agenda}</p>
              ) : (
                <p className="text-slate-500">{t.meetingDetail.noAgenda}</p>
              )}
            </CardBody>
          </Card>

          {meeting.notes && (
            <Card>
              <CardHeader title={t.meetingDetail.notes} />
              <CardBody>
                <p className="whitespace-pre-wrap text-slate-800">{meeting.notes}</p>
              </CardBody>
            </Card>
          )}

          <Card>
            <CardHeader title={t.meetingDetail.conflicts} />
            <CardBody className="space-y-4">
              {meeting.conflicts.length === 0 ? (
                <p className="text-slate-500">{t.meetingDetail.noConflicts}</p>
              ) : (
                <>
                  <ConflictList title={t.meetingDetail.overriddenBy} items={overriddenBy} />
                  <ConflictList title={t.meetingDetail.overrides} items={overrides} />
                </>
              )}
            </CardBody>
          </Card>
        </div>

        <Card className="self-start">
          <CardHeader
            title={`${t.meetingDetail.people} (${formatNumber(meeting.participants.length)})`}
          />
          <ul className="divide-y divide-slate-100" data-testid="meeting-people">
            {meeting.participants.map((p) => (
              <li key={p.id} className="flex items-start justify-between gap-3 px-4 py-2.5 sm:px-5">
                <div className="min-w-0">
                  <p className="font-medium text-slate-900">{names.of(p)}</p>
                  <p className="text-xs text-slate-500">
                    {[names.maybe(p.designation), names.maybe(p.wing)]
                      .filter(Boolean)
                      .join(" · ") || "—"}
                  </p>
                </div>
                <RoleBadge role={p.role} />
              </li>
            ))}
          </ul>
          {meeting.guests.length > 0 && (
            <>
              <CardHeader
                className="border-t border-slate-200"
                title={`${t.meetingDetail.guests} (${formatNumber(meeting.guests.length)})`}
              />
              <ul className="divide-y divide-slate-100" data-testid="meeting-guests">
                {meeting.guests.map((g) => (
                  <li
                    key={g.id}
                    className="flex items-start justify-between gap-3 px-4 py-2.5 sm:px-5"
                  >
                    <div className="min-w-0">
                      <p className="font-medium text-slate-900">{g.name}</p>
                      {/* v1.24: shown by the name exactly as entered; details only as given. */}
                      <p className="text-xs break-words text-slate-500">
                        {[g.designation, g.organization, g.email].filter(Boolean).join(" · ")}
                        {!g.hasEmail && (
                          <span data-testid="guest-no-email">
                            {g.designation || g.organization ? " · " : ""}
                            {t.meetingDetail.guestNoEmail}
                          </span>
                        )}
                      </p>
                    </div>
                    {g.isChair && <RoleBadge role="CHAIR" />}
                  </li>
                ))}
              </ul>
            </>
          )}
        </Card>
      </div>
    </div>
  );
}

export function MeetingDetailView({ id }: { id: string }) {
  const meeting = useQuery({ queryKey: queryKeys.meeting(id), queryFn: () => meetingsApi.get(id) });
  if (meeting.isPending) return <LoadingBlock />;
  if (meeting.isError) {
    // Outsiders and unknown ids get 404 from the backend (existence is not revealed).
    if (
      isApiError(meeting.error) &&
      (meeting.error.status === 404 || meeting.error.status === 400)
    ) {
      return <MeetingNotFound />;
    }
    return <ErrorAlert error={meeting.error} onRetry={() => void meeting.refetch()} />;
  }
  return <Detail meeting={meeting.data} />;
}
