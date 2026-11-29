import type { Me } from "./types";

type HasRole = Pick<Me, "role"> | null | undefined;

/** ADMIN or SUPER_ADMIN (SPEC.md §5). */
export function isAdmin(user: HasRole): boolean {
  return user?.role === "ADMIN" || user?.role === "SUPER_ADMIN";
}
