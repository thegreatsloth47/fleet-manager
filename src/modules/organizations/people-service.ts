import "server-only";
import { isUuid, type AssetResult } from "@/modules/assets/vehicle";
import { createClient } from "@/lib/supabase/server";
import { deliverInvitation } from "./invitation-delivery";
import {
  canInviteRole,
  invitationState,
  isInvitationToken,
  isRole,
  unavailableInvitation,
  type Invitation,
  type Member,
} from "./people";

export async function authorizePeople(organizationId: string): Promise<
  AssetResult<{
    db: Awaited<ReturnType<typeof createClient>>;
    role: "owner" | "admin";
  }>
> {
  if (!isUuid(organizationId))
    return { status: 400, error: "Invalid organization." };
  const db = await createClient();
  const {
    data: { user },
    error: authError,
  } = await db.auth.getUser();
  if (!user || authError) return { status: 401, error: "Sign in to continue." };
  const { data, error } = await db
    .from("memberships")
    .select("role")
    .eq("organization_id", organizationId)
    .eq("user_id", user.id)
    .eq("status", "active")
    .maybeSingle();
  if (error)
    return { status: 500, error: "Unable to verify management access." };
  if (data?.role !== "owner" && data?.role !== "admin")
    return { status: 404, error: "Organization management not found." };
  return { status: 200, data: { db, role: data.role } };
}

export async function loadPeople(organizationId: string): Promise<
  AssetResult<{
    members: Member[];
    invitations: Invitation[];
    role: "owner" | "admin";
  }>
> {
  const access = await authorizePeople(organizationId);
  if (!access.data) return access;
  const { db, role } = access.data;
  const { data: members, error: memberError } = await db.rpc(
    "organization_members",
    {
      target_organization_id: organizationId,
    },
  );
  if (memberError || !members) return commandError(memberError?.code);
  const { data: invitations, error } = await db
    .from("organization_invitations")
    .select("id,email,role,expires_at,accepted_at,cancelled_at")
    .eq("organization_id", organizationId)
    .order("issued_at", { ascending: false });
  if (error || !invitations)
    return { status: 500, error: "Unable to load invitations." };
  const now = Date.now();
  return {
    status: 200,
    data: {
      members,
      role,
      invitations: invitations.map((invitation) => ({
        ...invitation,
        state: invitationState(invitation, now),
      })),
    },
  };
}

function commandError(
  code?: string,
  conflict = "This record changed. Refresh before trying again.",
): AssetResult<never> {
  if (code === "PT409") return { status: 409, error: conflict };
  if (code === "42501")
    return {
      status: 403,
      error: "You do not have permission for this operation.",
    };
  if (code === "P0002")
    return { status: 404, error: "This record is no longer available." };
  if (code === "22023")
    return { status: 400, error: "Check the submitted details and try again." };
  return {
    status: 500,
    error: "The operation could not be completed. Refresh before trying again.",
  };
}

export async function changePeople(
  organizationId: string,
  input: unknown,
): Promise<AssetResult<{ message: string }>> {
  const access = await authorizePeople(organizationId);
  if (!access.data) return access;
  const { db, role } = access.data;
  if (!input || typeof input !== "object" || !("action" in input))
    return commandError("22023");

  const { action } = input;
  const scope = { target_organization_id: organizationId };
  if (action === "set_role" || action === "revoke" || action === "reactivate") {
    if (role !== "owner") return commandError("42501");
    const userId = "userId" in input ? input.userId : undefined;
    const version = "version" in input ? input.version : undefined;
    const newRole = "role" in input ? input.role : undefined;
    if (
      typeof userId !== "string" ||
      !isUuid(userId) ||
      typeof version !== "number" ||
      !Number.isInteger(version) ||
      version < 0 ||
      version > 2147483647 ||
      (action === "revoke" ? newRole !== undefined : !isRole(newRole))
    )
      return commandError("22023");
    const { error } = await db.rpc("change_membership", {
      ...scope,
      target_user_id: userId,
      expected_version: version,
      action,
      ...(isRole(newRole) ? { new_role: newRole } : {}),
    });
    if (error)
      return commandError(
        error.code,
        error.message === "The last active owner must remain"
          ? "The last active owner must remain."
          : "Membership changed. Refresh before saving.",
      );
    return { status: 200, data: { message: "Membership updated." } };
  }

  if (action === "issue") {
    const email =
      "email" in input && typeof input.email === "string"
        ? input.email.trim().toLowerCase()
        : "";
    const targetRole = "role" in input ? input.role : undefined;
    if (
      email.length > 254 ||
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
      !isRole(targetRole)
    )
      return commandError("22023");
    if (!canInviteRole(role, targetRole)) return commandError("42501");
    const { data, error } = await db.rpc("issue_invitation", {
      ...scope,
      recipient_email: email,
      invitation_role: targetRole,
    });
    if (error || data?.length !== 1)
      return commandError(
        error?.code,
        "An invitation already exists. Refresh, then resend or cancel it.",
      );
    return finishInvitation(email, data[0]);
  }

  const id = "invitationId" in input ? input.invitationId : undefined;
  if (
    typeof id !== "string" ||
    !isUuid(id) ||
    (action !== "resend" && action !== "cancel")
  )
    return commandError("22023");
  const target = { ...scope, target_invitation_id: id };
  if (action === "cancel") {
    const { error } = await db.rpc("cancel_invitation", target);
    return error
      ? commandError(error.code)
      : { status: 200, data: { message: "Invitation cancelled." } };
  }

  // Resolve the immutable recipient from RLS-scoped data, never from the client.
  const { data: invitation, error: lookupError } = await db
    .from("organization_invitations")
    .select("email")
    .eq("organization_id", organizationId)
    .eq("id", id)
    .maybeSingle();
  if (lookupError || !invitation)
    return commandError(lookupError?.code ?? "P0002");
  const { data, error } = await db.rpc("resend_invitation", target);
  if (error || data?.length !== 1) return commandError(error?.code);
  return finishInvitation(invitation.email, data[0]);
}

async function finishInvitation(
  email: string,
  issued: { token: string; expires_at: string },
): Promise<AssetResult<{ message: string }>> {
  try {
    const status = await deliverInvitation({
      email,
      token: issued.token,
      expiresAt: issued.expires_at,
    });
    return {
      status: 200,
      data: {
        message:
          status === "disabled"
            ? "Invitation saved. Email delivery is disabled."
            : "Invitation submitted for delivery.",
      },
    };
  } catch {
    // Issuance committed. Report only the delivery outcome and allow explicit rotation.
    return {
      status: 200,
      data: {
        message:
          "Invitation saved. Delivery could not be confirmed. Use Resend to try again.",
      },
    };
  }
}

export async function acceptInvitation(
  token: unknown,
): Promise<AssetResult<{ path: string }>> {
  const db = await createClient();
  const {
    data: { user },
    error: authError,
  } = await db.auth.getUser();
  if (!user || authError)
    return { status: 401, error: "Sign in to accept the invitation." };
  if (!isInvitationToken(token))
    return { status: 400, error: unavailableInvitation };
  const { data, error } = await db.rpc("accept_invitation", { token });
  if (error?.code === "42501")
    return { status: 403, error: unavailableInvitation };
  if (error || !data)
    return {
      status: 500,
      error: "Unable to accept the invitation right now. Try again.",
    };
  return {
    status: 200,
    data: { path: `/organizations#organization-${encodeURIComponent(data)}` },
  };
}
