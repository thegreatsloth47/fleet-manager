import "server-only";

import { isUuid, type AssetResult } from "@/modules/assets/vehicle";
import { authorizePeople } from "./people-service";
import type { Member } from "./people";
import type { Operator, OperatorIdentityEvent } from "./operators";

export async function loadOperators(
  organizationId: string,
  historyId?: string,
  before?: number,
): Promise<
  AssetResult<{
    operators: Operator[];
    members: Pick<Member, "user_id" | "email" | "role" | "status">[];
    history?: {
      operator: Operator;
      events: OperatorIdentityEvent[];
      nextBefore?: number;
    };
  }>
> {
  const access = await authorizePeople(organizationId);
  if (!access.data) return access;
  const { db } = access.data;
  const scope = { target_organization_id: organizationId };
  const { data: roster, error: rosterError } = await db.rpc(
    "organization_members",
    scope,
  );
  if (rosterError || !roster) return operatorError(rosterError?.code);
  const members = roster.map(({ user_id, email, role, status }) => ({
    user_id,
    email,
    role,
    status,
  }));
  const { data: operators, error } = await db
    .from("operators")
    .select("id,name,member_user_id,archived_at")
    .eq("organization_id", organizationId)
    .order("name")
    .order("id");
  if (error || !operators) return operatorError(error?.code);
  if (!historyId) return { status: 200, data: { operators, members } };
  const operator = operators.find((row) => row.id === historyId);
  if (!operator) return { status: 404, error: "Operator not found." };
  const query = db
    .from("operator_identity_events")
    .select(
      "id,action,actor_id,recorded_at,reason,previous_name,new_name,previous_member_user_id,new_member_user_id,previous_archived_at,new_archived_at",
    )
    .eq("organization_id", organizationId)
    .eq("operator_id", operator.id)
    .order("id", { ascending: false })
    .limit(51);
  if (before !== undefined) query.lt("id", before);
  const { data: events, error: historyError } = await query;
  if (historyError || !events) return operatorError(historyError?.code);
  return {
    status: 200,
    data: {
      operators,
      members,
      history: {
        operator,
        events: events.slice(0, 50),
        nextBefore: events.length > 50 ? events[49].id : undefined,
      },
    },
  };
}

export async function changeOperator(
  organizationId: string,
  input: unknown,
): Promise<AssetResult<{ message: string }>> {
  const access = await authorizePeople(organizationId);
  if (!access.data) return access;
  const { db } = access.data;
  if (!input || typeof input !== "object" || Array.isArray(input))
    return { status: 400, error: "Invalid operator operation." };

  const { action, operatorId, name, reason, memberId } = input as Record<
    string,
    unknown
  >;
  const scope = { target_organization_id: organizationId };
  const auditReason = typeof reason === "string" ? reason.trim() : "";
  if (
    Array.from(auditReason).length > 1000 ||
    (reason !== undefined && typeof reason !== "string")
  )
    return {
      status: 400,
      error: "Use at most 1,000 characters for the reason.",
    };
  if (
    action !== "create" &&
    (typeof operatorId !== "string" || !isUuid(operatorId))
  )
    return { status: 400, error: "Invalid operator." };
  const correction = auditReason ? { correction_reason: auditReason } : {};

  if (action === "create" || action === "rename") {
    const operatorName = typeof name === "string" ? name.trim() : "";
    if (!operatorName || Array.from(operatorName).length > 200)
      return {
        status: 400,
        error: "Enter an operator name of 1 to 200 characters.",
      };
    const { error } = await db.rpc("save_operator", {
      ...scope,
      target_operator_id:
        typeof operatorId === "string" && action === "rename"
          ? operatorId
          : null,
      operator_name: operatorName,
      ...correction,
    });
    return error
      ? operatorError(error.code, "operator")
      : {
          status: 200,
          data: {
            message:
              action === "create"
                ? "Operator created."
                : "Operator name saved.",
          },
        };
  }

  if (typeof operatorId !== "string")
    return { status: 400, error: "Invalid operator." };
  const target = { ...scope, target_operator_id: operatorId };
  if (action === "link") {
    if (
      memberId !== null &&
      (typeof memberId !== "string" || !isUuid(memberId))
    )
      return {
        status: 400,
        error: "Choose an active member or no linked account.",
      };
    const { error } = await db.rpc("set_operator_member", {
      ...target,
      target_user_id: memberId,
      ...correction,
    });
    return error
      ? operatorError(error.code, "link")
      : {
          status: 200,
          data: {
            message: memberId ? "Member link saved." : "Operator unlinked.",
          },
        };
  }
  if (action === "retire") {
    if (!auditReason)
      return {
        status: 400,
        error: "Enter a reason for retiring this operator.",
      };
    const { error } = await db.rpc("archive_operator", {
      ...target,
      archive_reason: auditReason,
    });
    return error
      ? operatorError(error.code, "retire")
      : { status: 200, data: { message: "Operator retired." } };
  }
  return { status: 400, error: "Invalid operator operation." };
}

function operatorError(
  code?: string,
  context?: "operator" | "link" | "retire",
): AssetResult<never> {
  switch (code) {
    case "42501":
    case "55000":
      return {
        status: 403,
        error: "Operator management is unavailable for this organization.",
      };
    case "P0002":
      return {
        status: 404,
        error:
          context === "link"
            ? "The operator or active member is no longer available. Refresh the directory."
            : "The operator is no longer available. Refresh the directory.",
      };
    case "22023":
      return { status: 400, error: "Enter a reason for this identity change." };
    case "23505":
      return {
        status: 409,
        error:
          "That member is already linked to another operator. Refresh the directory.",
      };
    case "PT409":
      return {
        status: 409,
        error:
          context === "retire"
            ? "Close active vehicle assignments before retiring this operator."
            : "The operator changed. Refresh the directory before trying again.",
      };
    default:
      return {
        status: 500,
        error:
          "Unable to complete the operator request. Refresh and try again.",
      };
  }
}
