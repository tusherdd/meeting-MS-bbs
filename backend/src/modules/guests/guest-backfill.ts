import { guestTextKey } from './guest-keys';

/**
 * v1.24 part 3: the backfill of migration GuestDirectory1795700000000 — existing meeting guests →
 * guest directory entries. In its own file: TypeORM loads every export of a migration file as a
 * migration. Unit-tested in guest-backfill.spec.ts.
 */
export interface BackfillGuestRow {
  id: string;
  name: string;
  designation: string | null;
  email: string | null;
  organizerId: string | null;
  createdAt: Date;
}

/** Rows (oldest first) → one directory entry per email (name key when there is none). */
export function groupGuestsForBackfill(rows: readonly BackfillGuestRow[]) {
  const groups = new Map<
    string,
    {
      name: string;
      designation: string | null;
      email: string | null;
      nameKey: string;
      createdById: string | null;
      useCount: number;
      lastUsedAt: Date;
      rowIds: string[];
    }
  >();
  for (const r of rows) {
    // Existing rows all have an email; the name key is the fallback for safety.
    // An empty name key (punctuation only) never groups rows: each gets its own entry.
    const nameKey = guestTextKey(r.name);
    const key = r.email
      ? `e:${r.email.toLowerCase()}`
      : nameKey
        ? `n:${nameKey}`
        : `row:${r.id}`;
    const g = groups.get(key);
    if (!g) {
      groups.set(key, {
        name: r.name,
        designation: r.designation || null,
        email: r.email ? r.email.toLowerCase() : null,
        nameKey: guestTextKey(r.name),
        createdById: r.organizerId,
        useCount: 1,
        lastUsedAt: r.createdAt,
        rowIds: [r.id],
      });
      continue;
    }
    // The latest row wins for the details (rows come oldest first).
    g.name = r.name;
    g.nameKey = guestTextKey(r.name);
    g.designation = r.designation || g.designation;
    g.useCount += 1;
    if (r.createdAt > g.lastUsedAt) g.lastUsedAt = r.createdAt;
    g.rowIds.push(r.id);
  }
  return [...groups.values()];
}
