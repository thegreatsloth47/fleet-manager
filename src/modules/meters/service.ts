import "server-only";
import { createClient } from "@/lib/supabase/server";
import { loadCapabilitySettings } from "@/modules/organizations/capability-service";
import type { CapabilitySettings } from "@/modules/organizations/capabilities";
import { getVehicles } from "@/modules/assets/queries";
import {
  parseMeterCommand,
  type MeterHistory,
  type MeterResult,
} from "./meter";

export async function getMileage(
  organizationId: string,
  assetId: string,
): Promise<
  MeterResult<{
    history: MeterHistory[];
    capabilities: CapabilitySettings;
    canManage: boolean;
    vehicleName: string;
  }>
> {
  const vehicle = await getVehicles(organizationId, { assetId });
  if (!vehicle.data) return vehicle;
  const supabase = await createClient();
  const [{ data, error }, capabilities] = await Promise.all([
    supabase.rpc("meter_history", {
      target_organization_id: organizationId,
      target_asset_id: assetId,
    }),
    loadCapabilitySettings(supabase, organizationId),
  ]);
  if (error || !data || !capabilities)
    return { status: 500, error: "Unable to load mileage history." };
  return {
    status: 200,
    data: {
      history: data,
      capabilities,
      vehicleName: vehicle.data.vehicles[0].name,
      canManage:
        capabilities.meters &&
        vehicle.data.canManage &&
        !vehicle.data.vehicles[0].archived_at,
    },
  };
}

export async function recordMileage(
  organizationId: string,
  assetId: string,
  input: unknown,
): Promise<MeterResult<{ id: string }>> {
  const vehicle = await getVehicles(organizationId, { assetId });
  if (!vehicle.data) return vehicle;
  if (!vehicle.data.canManage)
    return { status: 403, error: "Mileage management access required." };
  if (vehicle.data.vehicles[0].archived_at)
    return { status: 409, error: "Archived vehicles are read-only." };
  const parsed = parseMeterCommand(input);
  if (!parsed.data) return parsed;
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("record_meter_command", {
    target_organization_id: organizationId,
    target_asset_id: assetId,
    payload: parsed.data,
  });
  if (error) {
    if (error.code === "PT403")
      return {
        status: 403,
        error: "Mileage is disabled in organization settings.",
      };
    if (error.code === "42501")
      return { status: 403, error: "Mileage management access required." };
    if (error.code === "P0002")
      return { status: 404, error: "Vehicle or reading not found." };
    if (["23505", "40001"].includes(error.code))
      return {
        status: 409,
        error:
          "History changed or this observation time is already used. Reload and review the history.",
      };
    if (error.code === "55000")
      return { status: 409, error: "Archived vehicles are read-only." };
    if (
      ["23514", "23502", "22023", "22P02", "22007", "22008"].includes(
        error.code,
      )
    )
      return {
        status: 400,
        error:
          "Unable to save this reading. Check the earlier and later readings, starting total distance, old odometer’s final reading, and reading date and time.",
      };
    // Preserve the backend cause for server-side diagnosis without exposing it
    // to the browser or logging command contents, cookies, or credentials.
    console.error("record_meter_command failed", {
      organizationId,
      assetId,
      commandId: parsed.data.command_id,
      action: parsed.data.action,
      code: error.code,
      message: error.message,
    });
    return { status: 500, error: "Unable to record mileage." };
  }
  if (!data) return { status: 500, error: "Unable to record mileage." };
  return { status: 201, data: { id: data } };
}
