import { resolveOrganizationPage } from "@/modules/organizations/page-access";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { getVehicles } from "@/modules/assets/queries";
import VehicleForm from "../vehicle-form";
import { getMaintenance } from "@/modules/maintenance/service";
import MaintenanceStatus from "../../maintenance/maintenance-status";
import ArchiveButton from "../archive-button";

export const dynamic = "force-dynamic";
export default async function VehiclePage({
  params,
}: {
  params: Promise<{ organizationSlug: string; assetId: string }>;
}) {
  const { organizationSlug, assetId } = await params;
  const organizationId = await resolveOrganizationPage(organizationSlug);
  const result = await getVehicles(organizationId, { assetId });
  if (result.status === 401) redirect("/auth");
  if (result.status === 404 || result.status === 400) notFound();
  if (!result.data)
    return (
      <main>
        <p role="alert">{result.error}</p>
      </main>
    );
  const vehicle = result.data.vehicles[0];
  const maintenance = await getMaintenance(organizationId, assetId);
  const capabilities = maintenance.data?.capabilities;
  return (
    <main>
      <p>
        <Link
          href={`/${organizationSlug}/vehicles${vehicle.archived_at ? "?archived=true" : ""}`}
        >
          {vehicle.archived_at ? "Archived vehicles" : "Vehicles"}
        </Link>
        {" · "}
        <Link href={`/${organizationSlug}/dashboard`}>Dashboard</Link>
        {" · "}
        <Link href="/account">Account</Link>
      </p>
      <h1>{vehicle.name}</h1>
      <p>
        <Link href={`/${organizationSlug}/vehicles/${assetId}/mileage`}>
          {capabilities?.meters ? "Mileage" : "Mileage history"}
        </Link>
        {" · "}
        <Link href={`/${organizationSlug}/vehicles/${assetId}/service-history`}>
          {capabilities?.service
            ? "Service history"
            : "Service history (read-only)"}
        </Link>
      </p>
      <section>
        <h2>
          {capabilities?.maintenance ? "Maintenance" : "Maintenance history"}
        </h2>
        <p>
          <Link href={`/${organizationSlug}/vehicles/${assetId}/maintenance`}>
            {capabilities?.maintenance
              ? "Maintenance schedules"
              : "Maintenance schedule history"}
          </Link>
        </p>
        {maintenance.error && <p role="alert">{maintenance.error}</p>}
        {maintenance.data && !maintenance.data.items.length && (
          <p>No maintenance schedules assigned.</p>
        )}
        {maintenance.data?.items.map((item) => (
          <div key={item.id}>
            <h3>{item.name}</h3>
            <MaintenanceStatus
              item={item}
              historical={!capabilities?.maintenance}
            />
          </div>
        ))}
      </section>
      {vehicle.archived_at && <p>Archived — read-only</p>}
      <dl>
        <dt>Status</dt>
        <dd>{vehicle.status === "active" ? "Active" : "Out of service"}</dd>
        {(
          [
            ["make", "Make"],
            ["model", "Model"],
            ["year", "Year"],
            ["vin", "VIN"],
            ["plate", "License plate"],
            ["jurisdiction", "Registration state/province"],
            ["description", "Description"],
          ] as const
        ).map(([key, label]) => (
          <div key={key}>
            <dt>{label}</dt>
            <dd style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>
              {vehicle[key] ?? "Not provided"}
            </dd>
          </div>
        ))}
      </dl>
      {result.data.canManage && !vehicle.archived_at && (
        <>
          <VehicleForm
            organizationSlug={organizationSlug}
            key={vehicle.id + JSON.stringify(vehicle)}
            organizationId={organizationId}
            vehicle={vehicle}
          />
          <ArchiveButton organizationId={organizationId} assetId={assetId} />
        </>
      )}
    </main>
  );
}
