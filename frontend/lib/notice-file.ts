/**
 * Client-side pre-check of a chosen meeting file — notice, other attachments (the backend decides
 * by the bytes). v1.22: only PDF, JPG or PNG, at most 5 MB (DOCX and 10 MB until v1.21).
 */
export const NOTICE_MAX_BYTES = 5 * 1024 * 1024;
const NOTICE_NAME = /\.(pdf|jpe?g|png)$/i;

export function noticeFileProblem(file: File): "type" | "size" | null {
  if (!NOTICE_NAME.test(file.name)) return "type";
  if (file.size > NOTICE_MAX_BYTES) return "size";
  return null;
}
