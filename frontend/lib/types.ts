/**
 * Friendly names for the backend DTOs. The source of truth is lib/api-schema.ts, generated from
 * docs/openapi.json (`npm run gen:api`) — never edit that file by hand.
 */
import type { components } from "./api-schema";

type S = components["schemas"];

// Errors -----------------------------------------------------------------------------------------
/** Every backend error: `{ statusCode, message, error, requestId }` (+ extra fields like `blocking`). */
export interface ApiErrorBody {
  statusCode: number;
  message: string | string[];
  error?: string;
  /** v1.6: stable message code (same in both languages); `codes` for validation lists. */
  code?: string;
  codes?: string[];
  requestId?: string;
  [extra: string]: unknown;
}

// Android app (v1.25 part 2) -------------------------------------------------------------------
export type AndroidVersion = S["AndroidVersionResponseDto"];
/** v1.26: POST /devices/test. */
export type PushTestResult = S["PushTestResponseDto"];

// Auth -------------------------------------------------------------------------------------------
export type Me = S["MeResponseDto"];
export type Role = Me["role"];
export type LoginInput = S["LoginDto"];
export type LoginResponse = S["LoginResponseDto"];
export type ChangePasswordInput = S["ChangePasswordDto"];
export type ChangePasswordResponse = S["ChangePasswordResponseDto"];
export type ForgotPasswordInput = S["ForgotPasswordDto"];
export type ResetPasswordInput = S["ResetPasswordDto"];
export type MessageResponse = S["MessageResponseDto"];

// Users, designations, wings, profile ------------------------------------------------------------
export type DirectoryEntry = S["DirectoryEntryDto"];
/** v1.16 structured additional charge (SPEC.md §6.2). */
export type AdditionalCharge = S["AdditionalChargeDto"];
export type UserSummary = S["UserSummaryDto"];
export type UserDetail = S["UserDetailDto"];
export type CreateUserInput = S["CreateUserDto"];
export type UpdateUserInput = S["UpdateUserDto"];
export type Designation = S["DesignationResponseDto"];
export type Wing = S["WingResponseDto"];
export type Profile = S["ProfileResponseDto"];
export type UpdateProfileInput = S["UpdateProfileDto"];
export type ChangeRequest = S["ChangeRequestResponseDto"];
export type CreateChangeRequestInput = S["CreateChangeRequestDto"];
/** v1.26 part C: POST /profile/login-email. */
export type ChangeLoginEmailInput = S["ChangeLoginEmailDto"];
export type ChangeRequestStatus = ChangeRequest["status"];
export type ChangeRequestType = ChangeRequest["type"];
/** `isActive` has a server default (true), so it is optional here (the generator marks it required). */
type OptionalActive<T> = Omit<T, "isActive"> & { isActive?: boolean };
export type CreateDesignationInput = OptionalActive<S["CreateDesignationDto"]>;
export type UpdateDesignationInput = Partial<S["UpdateDesignationDto"]>;
export type CreateWingInput = OptionalActive<S["CreateWingDto"]>;
export type UpdateWingInput = Partial<S["UpdateWingDto"]>;
export type UserMessage = S["UserMessageResponseDto"];

// Meetings and conflicts -------------------------------------------------------------------------
export type MeetingSummary = S["MeetingSummaryDto"];
export type MeetingDetail = S["MeetingDetailDto"];
export type MeetingStatus = MeetingSummary["status"];
export type MeetingRole = NonNullable<MeetingSummary["myRole"]>;
export type Participant = S["ParticipantDto"];
export type CreateMeetingInput = S["CreateMeetingDto"];
export type UpdateMeetingInput = S["UpdateMeetingDto"];
export type CheckConflictsInput = S["CheckConflictsDto"];
export type CheckConflictsResponse = S["CheckConflictsResponseDto"];
export type Clash = S["ClashDto"];
export type MeetingConflict = S["MeetingConflictDto"];
export type ConflictListItem = S["ConflictListItemDto"];
export type ConflictMeetingRef = S["ConflictMeetingRefDto"];
export type ConflictStatus = ConflictListItem["status"];

// Notifications ----------------------------------------------------------------------------------
export type AppNotification = S["NotificationResponseDto"];
export type UnreadCount = S["UnreadCountDto"];

// Reports and admin ------------------------------------------------------------------------------
/** day / week / month / year; "custom" (v1.15) is a chosen date range, see lib/report-range.ts. */
export type ReportPeriod = Exclude<S["PeriodDto"]["period"], "custom">;
export type PersonalReport = S["PersonalReportDto"];
export type OfficeReport = S["OfficeReportDto"];
export type AdminStats = S["AdminStatsDto"];
export type AuditLogItem = S["AuditLogItemDto"];
export type AppSettings = S["AppSettingsDto"];
export type UpdateAppSettingsInput = S["UpdateAppSettingsDto"];
export type NoticeExtractionMethod = AppSettings["noticeExtractionMethod"];
// v1.23 part 1: storage limit of meeting files (SPEC.md §6.14).
export type StorageUsage = S["StorageUsageDto"];
export type StoragePreview = S["StoragePreviewDto"];
// v1.21 part 3: "fill the meeting form from the notice" (SPEC.md §6.12).
export type NoticeExtractResult = S["NoticeExtractResponseDto"];
export type NoticeMatchedOfficer = S["MatchedOfficerDto"];
export type NoticeUnmatchedReason = S["UnmatchedParticipantDto"]["reason"];
/** v1.24: a guest directory entry in the notice result (never email or phone). */
export type NoticeMatchedGuest = S["MatchedGuestDto"];
// v1.24 part 3: the guest directory "অতিথি তালিকা" (SPEC.md §6.15).
export type GuestSuggestion = S["GuestSuggestionDto"];
export type GuestContact = S["GuestContactDto"];
export type UpdateGuestContactInput = S["UpdateGuestContactDto"];
export type GuestSuggestField = "name" | "designation" | "organization";
export type EmailOutboxItem = S["EmailOutboxItemDto"];
export type EmailStatus = EmailOutboxItem["status"];
export type AuditAction = AuditLogItem["action"];

// Pagination -------------------------------------------------------------------------------------
export type PageMeta = S["PaginatedResponseDto"];
export type Paginated<T> = PageMeta & { items: T[] };
export type PeriodDto = S["PeriodDto"];
export type ReportMeeting = S["ReportMeetingDto"];

// Meeting minutes (v1.11, code name "decisions") ----------------------------------------------------------------------
export type DecisionStatus = S["DecisionStatus"];
export type DecisionDetail = S["DecisionDetailDto"];
export type DecisionFile = S["DecisionFileDto"];
/** v1.13: the uploaded meeting notice "সভার নোটিশ" (SPEC.md §6.8). */
export type NoticeFile = S["NoticeFileDto"];
/** v1.17: the other attachments "অন্যান্য সংযুক্তি" (SPEC.md §6.11). */
export type MeetingAttachment = S["AttachmentDto"];
export type AttachmentList = S["AttachmentListDto"];
export type DecisionSummary = S["DecisionSummaryDto"];
export type DayCount = S["DayCountDto"];
export type StatusCounts = S["StatusCountsDto"];
/** v1.15 office report (SPEC.md §6.10). */
export type OfficeMeetingRow = S["OfficeMeetingRowDto"];
