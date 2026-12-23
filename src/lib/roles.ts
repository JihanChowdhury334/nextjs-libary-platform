/**
 * Role vocabulary, with no database or server-only imports, so client
 * components can check a role without dragging `pg` into the browser bundle.
 */

export const ROLES = ["attendee", "organizer", "admin"] as const;
export type Role = (typeof ROLES)[number];

/** Roles allowed to add events and see the figures. */
export const STAFF_ROLES: readonly Role[] = ["organizer", "admin"];

export function isRole(value: unknown): value is Role {
  return typeof value === "string" && (ROLES as readonly string[]).includes(value);
}
