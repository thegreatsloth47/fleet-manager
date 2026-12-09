import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { isUuid } from "@/modules/assets/vehicle";
import { loadOperators } from "@/modules/organizations/operator-service";
import { resolveOrganizationPage } from "@/modules/organizations/page-access";
import OperatorDirectory from "./operator-directory";

export const dynamic = "force-dynamic";

const actions = {
  rename: "Name corrected",
  link: "Member link changed",
  membership_revoked: "Member unlinked after revocation",
  archive: "Operator retired",
} as const;

const dateFormat = new Intl.DateTimeFormat("en", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "UTC",
});

export default async function OperatorsPage({
  params,
  searchParams,
}: {
  params: Promise<{ organizationSlug: string }>;
  searchParams: Promise<{
    history?: string | string[];
    before?: string | string[];
  }>;
}) {
  const { organizationSlug } = await params;
  const query = await searchParams;
  const historyId =
    typeof query.history === "string" && isUuid(query.history)
      ? query.history
      : undefined;
  const cursor =
    typeof query.before === "string" && /^\d+$/.test(query.before)
      ? Number(query.before)
      : undefined;
  const before =
    cursor !== undefined && cursor > 0 && Number.isSafeInteger(cursor)
      ? cursor
      : undefined;
  const root = `/${organizationSlug}/operators`;
  const organizationId = await resolveOrganizationPage(organizationSlug);
  const result = await loadOperators(organizationId, historyId, before);
  if (result.status === 401) redirect("/auth");
  if (result.status === 403 || result.status === 404) notFound();

  if (result.data?.history) {
    const { operator, events, nextBefore } = result.data.history;
    const members = result.data.members;
    function identity(id: string | null) {
      return id
        ? (members.find((member) => member.user_id === id)?.email ??
            `Account ${id}`)
        : "No linked member";
    }
    return (
      <main>
        <p>
          <Link href={root}>Operators</Link>
        </p>
        <h1>Identity history for {operator.name}</h1>
        {!events.length && <p>No identity changes recorded on this page.</p>}
        <ol>
          {events.map((event) => (
            <li key={event.id}>
              <h2>{actions[event.action]}</h2>
              <p>
                <time dateTime={event.recorded_at}>
                  {dateFormat.format(new Date(event.recorded_at))} UTC
                </time>
              </p>
              <dl>
                <dt>Changed by</dt>
                <dd>{identity(event.actor_id)}</dd>
                <dt>Reason</dt>
                <dd>{event.reason}</dd>
                <dt>Previous values</dt>
                <dd>
                  {event.previous_name} ·{" "}
                  {identity(event.previous_member_user_id)} ·{" "}
                  {event.previous_archived_at ? "Retired" : "Active"}
                </dd>
                <dt>New values</dt>
                <dd>
                  {event.new_name} · {identity(event.new_member_user_id)} ·{" "}
                  {event.new_archived_at ? "Retired" : "Active"}
                </dd>
              </dl>
            </li>
          ))}
        </ol>
        {before && (
          <p>
            <Link href={`${root}?history=${operator.id}`}>
              Latest identity changes
            </Link>
          </p>
        )}
        {nextBefore && (
          <p>
            <Link href={`${root}?history=${operator.id}&before=${nextBefore}`}>
              Older identity changes
            </Link>
          </p>
        )}
      </main>
    );
  }

  return (
    <main>
      <p>
        <Link href="/organizations">Organizations</Link>
        {" · "}
        <Link href={`/${organizationSlug}/members`}>
          Members and invitations
        </Link>
      </p>
      <h1>Operators</h1>
      {result.data ? (
        <OperatorDirectory
          organizationId={organizationId}
          href={root}
          operators={result.data.operators}
          activeMembers={result.data.members.filter(
            (member) => member.status === "active",
          )}
        />
      ) : (
        <p role="alert">{result.error}</p>
      )}
    </main>
  );
}
