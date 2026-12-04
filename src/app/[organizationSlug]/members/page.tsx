import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { resolveOrganizationPage } from "@/modules/organizations/page-access";
import { loadPeople } from "@/modules/organizations/people-service";
import PeopleManagement from "./people-management";

export const dynamic = "force-dynamic";

export default async function MembersPage({
  params,
}: {
  params: Promise<{ organizationSlug: string }>;
}) {
  const { organizationSlug } = await params;
  const organizationId = await resolveOrganizationPage(organizationSlug);
  const result = await loadPeople(organizationId);
  if (result.status === 401) redirect("/auth");
  if (result.status === 400 || result.status === 403 || result.status === 404)
    notFound();

  return (
    <main>
      <p>
        <Link href="/organizations">Organizations</Link>
        {" · "}
        <Link href={`/${organizationSlug}/dashboard`}>Dashboard</Link>
      </p>
      <h1>Members and invitations</h1>
      {result.data ? (
        <PeopleManagement organizationId={organizationId} {...result.data} />
      ) : (
        <p role="alert">{result.error}</p>
      )}
    </main>
  );
}
