import { resolveOrganizationPage } from "@/modules/organizations/page-access";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { getAccessibleOrganizations } from "@/modules/organizations/queries";
import { getOrganizationCapabilitySettings } from "@/modules/organizations/capability-service";
import { getVehicles } from "@/modules/assets/queries";

export const dynamic = "force-dynamic";

export default async function VehiclesPage({
  params,
  searchParams,
}: {
  params: Promise<{ organizationSlug: string }>;
  searchParams: Promise<{ archived?: string }>;
}) {
  const { organizationSlug } = await params;
  const organizationId = await resolveOrganizationPage(organizationSlug);
  const archived = (await searchParams).archived === "true";
  const result = await getVehicles(organizationId, { archived });
  if (result.status === 401) redirect("/auth");
  if (result.status === 404 || result.status === 400) notFound();
  const [organization, capabilityResult] = result.data
    ? await Promise.all([
        getAccessibleOrganizations(organizationId),
        getOrganizationCapabilitySettings(organizationId),
      ])
    : [];
  const maintenanceEnabled = capabilityResult?.data?.settings.maintenance;
  const path = `/${organizationSlug}/vehicles`;
  return (
    <main>
      <p>
        <Link href="/organizations">Organizations</Link>
        {" · "}
        <Link href={`/${organizationSlug}/dashboard`}>Dashboard</Link>
        {" · "}
        <Link href={`/${organizationSlug}/maintenance`}>
          {maintenanceEnabled
            ? "Maintenance templates"
            : "Maintenance template history"}
        </Link>
        {" · "}
        <Link href="/account">Account</Link>
      </p>
      <p>{organization?.body.organizations?.[0]?.name}</p>
      <h1>{archived ? "Archived vehicles" : "Vehicles"}</h1>
      <p>
        <Link href={archived ? path : `${path}?archived=true`}>
          {archived ? "View current vehicles" : "View archived vehicles"}
        </Link>
      </p>
      {!result.data ? (
        <p role="alert">{result.error}</p>
      ) : (
        <>
          {result.data.canManage && (
            <p>
              <Link href={`${path}/new`}>Add vehicle</Link>
            </p>
          )}
          {result.data.vehicles.length ? (
            <ul>
              {result.data.vehicles.map((v) => (
                <li key={v.id}>
                  <Link href={`${path}/${v.id}`}>{v.name}</Link> —{" "}
                  {v.status === "active" ? "Active" : "Out of service"}
                </li>
              ))}
            </ul>
          ) : (
            <p>{archived ? "No archived vehicles." : "No vehicles yet."}</p>
          )}
        </>
      )}
    </main>
  );
}
