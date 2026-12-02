import "server-only";
import { authorizeVehicles } from "@/modules/assets/access";
import type { AssetResult } from "@/modules/assets/vehicle";
import type { createClient } from "@/lib/supabase/server";
import {
  parseCapabilityChanges,
  type CapabilitySettings,
} from "./capabilities";

export async function loadCapabilitySettings(
  db: Awaited<ReturnType<typeof createClient>>,
  organizationId: string,
): Promise<CapabilitySettings | null> {
  const { data, error } = await db.rpc("organization_capability_settings", {
    target_organization_id: organizationId,
  });
  return error || data?.length !== 1 ? null : data[0];
}

export async function getOrganizationCapabilitySettings(
  organizationId: string,
) {
  const access = await authorizeVehicles(organizationId);
  if (!access.data) return { status: access.status, error: access.error };
  const { canManage, supabase } = access.data;
  const settings = await loadCapabilitySettings(supabase, organizationId);
  if (!settings)
    return { status: 500, error: "Unable to load capability settings." };
  return {
    status: 200,
    data: { settings, canManage: canManage && settings.active },
  };
}

export async function saveOrganizationCapabilities(
  organizationId: string,
  input: unknown,
): Promise<AssetResult<{ version: number }>> {
  const access = await authorizeVehicles(organizationId, true);
  if (!access.data) return access;
  const parsed = parseCapabilityChanges(input);
  if (!parsed) return { status: 400, error: "Invalid capability changes." };
  const { data, error } = await access.data.supabase.rpc(
    "save_organization_capabilities",
    {
      target_organization_id: organizationId,
      ...parsed,
    },
  );
  if (error?.code === "42501")
    return { status: 403, error: "These settings are read-only." };
  if (error?.code === "PT409")
    return { status: 409, error: "Settings changed. Reload before saving." };
  if (error?.code === "23514")
    return { status: 400, error: "Maintenance requires mileage." };
  if (error || data === null)
    return { status: 500, error: "Unable to save capability settings." };
  return { status: 200, data: { version: data } };
}
