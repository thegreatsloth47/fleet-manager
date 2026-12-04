import type { Database } from "@/lib/supabase/database.types";

export const roleLabels = {
  owner: "Owner",
  admin: "Admin",
  driver: "Driver",
  read_only: "Read-only",
} as const;

export type Role = keyof typeof roleLabels;
export const roles = Object.keys(roleLabels) as Role[];

export function isRole(value: unknown): value is Role {
  return typeof value === "string" && Object.hasOwn(roleLabels, value);
}

export function canManagePeople(role: string | undefined) {
  return role === "owner" || role === "admin";
}

export function canInviteRole(actor: string, role: Role) {
  return (
    actor === "owner" ||
    (actor === "admin" && (role === "driver" || role === "read_only"))
  );
}

export type Member =
  Database["public"]["Functions"]["organization_members"]["Returns"][number];
type InvitationFields = Pick<
  Database["public"]["Tables"]["organization_invitations"]["Row"],
  "id" | "email" | "role" | "expires_at" | "accepted_at" | "cancelled_at"
>;

export function invitationState(invitation: InvitationFields, now: number) {
  if (invitation.accepted_at) return "Accepted";
  if (invitation.cancelled_at) return "Cancelled";
  return Date.parse(invitation.expires_at) <= now ? "Expired" : "Pending";
}

export type Invitation = InvitationFields & {
  state: ReturnType<typeof invitationState>;
};

export const unavailableInvitation =
  "This invitation is unavailable. It may have expired, been cancelled or used, or belong to a different confirmed email.";

export function isInvitationToken(value: unknown): value is string {
  return typeof value === "string" && /^[0-9a-f]{64}$/.test(value);
}
