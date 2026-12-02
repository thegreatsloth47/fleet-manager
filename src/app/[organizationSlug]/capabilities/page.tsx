import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { resolveOrganizationPage } from "@/modules/organizations/page-access";
import { getOrganizationCapabilitySettings } from "@/modules/organizations/capability-service";
import {
  capabilityKeys,
  capabilityLabels,
} from "@/modules/organizations/capabilities";
import CapabilityForm from "./capability-form";

export const dynamic = "force-dynamic";

export default async function CapabilityPage({
  params,
}: {
  params: Promise<{ organizationSlug: string }>;
}) {
  const { organizationSlug } = await params;
  const organizationId = await resolveOrganizationPage(organizationSlug);
  const result = await getOrganizationCapabilitySettings(organizationId);
  if (result.status === 401) redirect("/auth");
  if (result.status === 400 || result.status === 404) notFound();
  const config = result.data;
  return (
    <main>
      <p>
        <Link href={`/${organizationSlug}/dashboard`}>Dashboard</Link>
      </p>
      <h1>Organization capabilities</h1>
      {!config ? (
        <p role="alert">{result.error}</p>
      ) : config.canManage ? (
        <>
          <p>
            Disabling a capability stops new changes and preserves its history.
            Maintenance requires mileage.
          </p>
          <CapabilityForm
            key={config.settings.version}
            organizationId={organizationId}
            settings={config.settings}
          />
        </>
      ) : (
        <dl>
          {capabilityKeys.map((key) => (
            <div key={key}>
              <dt>{capabilityLabels[key]}</dt>
              <dd>{config.settings[key] ? "Enabled" : "Disabled"}</dd>
            </div>
          ))}
        </dl>
      )}
    </main>
  );
}
