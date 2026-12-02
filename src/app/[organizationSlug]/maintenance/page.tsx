import { resolveOrganizationPage } from "@/modules/organizations/page-access";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { getVehicles } from "@/modules/assets/queries";
import { getMaintenance } from "@/modules/maintenance/service";
import { templateScheduleVersions } from "@/modules/maintenance/maintenance";
import MaintenanceForm from "./maintenance-form";
export const dynamic = "force-dynamic";
export default async function MaintenancePage({
  params,
  searchParams,
}: {
  params: Promise<{ organizationSlug: string }>;
  searchParams?: Promise<{ vehicle?: string }>;
}) {
  const { organizationSlug } = await params;
  const organizationId = await resolveOrganizationPage(organizationSlug);
  const result = await getMaintenance(organizationId);
  if (result.status === 401) redirect("/auth");
  if (result.status === 404 || result.status === 400) notFound();
  if (!result.data)
    return (
      <main>
        <p role="alert">{result.error}</p>
      </main>
    );
  const { capabilities } = result.data;
  const canManage = result.data.canManage && capabilities.maintenance;
  const vehicleId = (await searchParams)?.vehicle;
  const vehicleResult = vehicleId
    ? await getVehicles(organizationId, { assetId: vehicleId })
    : undefined;
  if (vehicleResult?.status === 401) redirect("/auth");
  if (vehicleResult?.status === 400 || vehicleResult?.status === 404)
    notFound();
  if (vehicleResult?.error)
    return (
      <main>
        <p role="alert">{vehicleResult.error}</p>
      </main>
    );
  const vehicle = vehicleResult?.data?.vehicles[0];
  return (
    <main>
      <p>
        <Link href="/organizations">Organizations</Link>
        {" · "}
        <Link href="/account">Account</Link>
      </p>
      <p>
        <Link href={`/${organizationSlug}/dashboard`}>Dashboard</Link>
        {" · "}
        <Link href={`/${organizationSlug}/vehicles`}>Vehicles</Link>
      </p>
      <p>{result.data.organizationName}</p>
      <h1>
        {capabilities.maintenance
          ? "Maintenance templates"
          : "Maintenance template history"}
      </h1>
      {vehicle && (
        <p>
          <Link
            href={`/${organizationSlug}/vehicles/${vehicle.id}/maintenance`}
          >
            Back to {vehicle.name} maintenance
          </Link>
        </p>
      )}
      {capabilities.maintenance && (
        <p>
          Set how often a service is needed, then add it to a vehicle’s
          maintenance schedules. When editing a template, choose future
          schedules only or also update linked schedules. Customized schedules
          and archived vehicles keep their settings. Disabling a template hides
          alerts for its schedules without changing when service is due.
        </p>
      )}
      {!canManage && <p>Maintenance is read-only.</p>}
      {canManage && (
        <section id="new-template">
          <MaintenanceForm organizationId={organizationId} />
        </section>
      )}
      {!result.data.templates.length && <p>No maintenance templates yet.</p>}
      {result.data.templates.map((t) => (
        <section key={t.id}>
          <h2>{t.name}</h2>
          <p>{t.enabled ? "Enabled" : "Disabled"}</p>
          <p>
            {t.distance_interval !== null &&
              `Every ${t.distance_interval} ${t.distance_unit}. `}
            {t.time_interval !== null &&
              `Every ${t.time_interval} ${t.time_unit}. `}
            Upcoming {t.upcoming_percent}%; due {t.due_percent}%.
          </p>
          {canManage && (
            <details>
              <summary>Edit template</summary>
              <MaintenanceForm
                key={`${t.id}-${t.version}`}
                organizationId={organizationId}
                template={t}
                scheduleVersions={templateScheduleVersions(
                  result.data!.items,
                  t.id,
                )}
              />
            </details>
          )}
        </section>
      ))}
    </main>
  );
}
