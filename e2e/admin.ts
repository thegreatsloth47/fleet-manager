import { randomBytes, randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { createClient } from "@supabase/supabase-js";
import type { Database } from "../src/lib/supabase/database.types";
import { configuration } from "./environment.mjs";

export type TestUser = { id: string; email: string; password: string };
type UserRecord = Omit<TestUser, "password">;
type OrganizationRecord = { name: string; ownerId: string; id?: string };
type CapabilityEvent = Pick<
  Database["public"]["Tables"]["organization_capability_events"]["Row"],
  "organization_id" | "version" | "capability_key" | "actor_id"
>;
function sameCapabilityEvent(a: CapabilityEvent, b: CapabilityEvent) {
  return (
    a.organization_id === b.organization_id &&
    a.version === b.version &&
    a.capability_key === b.capability_key &&
    a.actor_id === b.actor_id
  );
}
function validCapabilityEvent(
  value: unknown,
  orgIds: string[],
  userIds: string[],
): value is CapabilityEvent {
  if (!value || typeof value !== "object") return false;
  const row = value as Record<string, unknown>;
  return (
    typeof row.organization_id === "string" &&
    orgIds.includes(row.organization_id) &&
    typeof row.actor_id === "string" &&
    userIds.includes(row.actor_id) &&
    typeof row.version === "number" &&
    Number.isSafeInteger(row.version) &&
    row.version > 0 &&
    (row.capability_key === "meters" ||
      row.capability_key === "maintenance" ||
      row.capability_key === "service")
  );
}
type InvitationIntent = { organizationId: string; recipientId: string };
const invitationColumns =
  "id,organization_id,email,issuer_id,accepted_by,generation,expires_at,cancelled_at,accepted_at";
type InvitationRecord = Pick<
  Database["public"]["Tables"]["organization_invitations"]["Row"],
  | "id"
  | "organization_id"
  | "email"
  | "issuer_id"
  | "accepted_by"
  | "generation"
  | "expires_at"
  | "cancelled_at"
  | "accepted_at"
>;

function validInvitation(
  value: unknown,
  orgIds: string[],
  users: UserRecord[],
  intents: InvitationIntent[],
): value is InvitationRecord {
  if (!value || typeof value !== "object") return false;
  const row = value as Record<string, unknown>;
  const recipient = users.find((user) => user.email === row.email);
  return (
    Object.keys(row).length === 9 &&
    typeof row.id === "string" &&
    uuid.test(row.id) &&
    typeof row.organization_id === "string" &&
    orgIds.includes(row.organization_id) &&
    Boolean(
      recipient &&
      intents.some(
        (intent) =>
          intent.organizationId === row.organization_id &&
          intent.recipientId === recipient.id,
      ),
    ) &&
    users.some((user) => user.id === row.issuer_id) &&
    (row.accepted_by === null || row.accepted_by === recipient?.id) &&
    (row.accepted_by === null
      ? row.accepted_at === null
      : typeof row.accepted_at === "string") &&
    (row.cancelled_at === null ||
      (typeof row.cancelled_at === "string" && row.accepted_at === null)) &&
    typeof row.expires_at === "string" &&
    typeof row.generation === "number" &&
    Number.isSafeInteger(row.generation) &&
    row.generation > 0
  );
}

function sameInvitation(saved: InvitationRecord, row: InvitationRecord) {
  return (
    saved.id === row.id &&
    saved.organization_id === row.organization_id &&
    saved.email === row.email &&
    saved.issuer_id === row.issuer_id &&
    saved.accepted_by === row.accepted_by &&
    saved.generation === row.generation &&
    saved.accepted_at === row.accepted_at &&
    saved.cancelled_at === row.cancelled_at &&
    saved.expires_at === row.expires_at
  );
}

type OperatorIntent = { organizationId: string; name: string; id?: string };
const operatorColumns = "id,organization_id,name,member_user_id,archived_at";
const operatorEventColumns =
  "id,organization_id,operator_id,actor_id,previous_member_user_id,new_member_user_id";
type OperatorRecord = Pick<
  Database["public"]["Tables"]["operators"]["Row"],
  "id" | "organization_id" | "name" | "member_user_id" | "archived_at"
>;
type OperatorEvent = Pick<
  Database["public"]["Tables"]["operator_identity_events"]["Row"],
  | "id"
  | "organization_id"
  | "operator_id"
  | "actor_id"
  | "previous_member_user_id"
  | "new_member_user_id"
>;

function validOperator(
  value: unknown,
  orgIds: string[],
  users: string[],
  intents: OperatorIntent[],
): value is OperatorRecord {
  if (!value || typeof value !== "object") return false;
  const row = value as Record<string, unknown>;
  return (
    typeof row.id === "string" &&
    uuid.test(row.id) &&
    typeof row.organization_id === "string" &&
    orgIds.includes(row.organization_id) &&
    typeof row.name === "string" &&
    intents.some(
      (intent) =>
        intent.organizationId === row.organization_id &&
        (intent.id ? intent.id === row.id : intent.name === row.name),
    ) &&
    (row.member_user_id === null ||
      (typeof row.member_user_id === "string" &&
        users.includes(row.member_user_id))) &&
    (row.archived_at === null ||
      (typeof row.archived_at === "string" && row.member_user_id === null))
  );
}

function validOperatorEvent(
  value: unknown,
  operators: OperatorRecord[],
  users: string[],
): value is OperatorEvent {
  if (!value || typeof value !== "object") return false;
  const row = value as Record<string, unknown>;
  return (
    typeof row.id === "number" &&
    Number.isSafeInteger(row.id) &&
    row.id > 0 &&
    operators.some(
      (operator) =>
        operator.id === row.operator_id &&
        operator.organization_id === row.organization_id,
    ) &&
    typeof row.actor_id === "string" &&
    users.includes(row.actor_id) &&
    [row.previous_member_user_id, row.new_member_user_id].every(
      (id) => id === null || (typeof id === "string" && users.includes(id)),
    )
  );
}

type DeletionPlan = {
  organizationIds: string[];
  assetIds: string[];
  meterIds: string[];
  entryIds: string[];
  revisionIds: string[];
  templateIds?: string[];
  assignmentIds?: string[];
  maintenanceRevisionIds?: number[];
  capabilityEvents?: CapabilityEvent[];
  invitations?: InvitationRecord[];
  operators?: OperatorRecord[];
  operatorEvents?: OperatorEvent[];
  serviceIds?: string[];
  serviceRevisionIds?: string[];
  serviceEffectIds?: string[];
  memberships: { organization_id: string; user_id: string }[];
};
type Manifest = {
  version: 1;
  project: string;
  runId: string;
  fixtureId: string;
  users: UserRecord[];
  organizations: OrganizationRecord[];
  invitationIntents?: InvitationIntent[];
  operatorIntents?: OperatorIntent[];
  cleaned: boolean;
  deletionPlan?: DeletionPlan;
};
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// This client never leaves the Node fixture process. Browser helpers receive only
// ordinary test-user credentials and public IDs, never the client or its key.
export class Fixtures {
  private readonly config = configuration();
  private readonly client = createClient<Database>(
    this.config.url,
    this.config.adminKey,
    {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
        detectSessionInUrl: false,
      },
    },
  );
  private readonly manifest: Manifest;
  private schemaVerified = false;
  readonly path: string;
  readonly prefix: string;

  constructor(runId: string, recoveryPath?: string) {
    if (!uuid.test(runId)) throw new Error("Invalid run UUID.");
    if (recoveryPath) {
      const parsed: unknown = JSON.parse(readFileSync(recoveryPath, "utf8"));
      if (
        !validManifest(parsed) ||
        parsed.runId !== runId ||
        parsed.project !== this.config.project
      )
        throw new Error(
          "Recovery manifest does not match the approved isolated E2E project/run.",
        );
      this.manifest = parsed;
      this.path = recoveryPath;
    } else {
      this.manifest = {
        version: 1,
        project: this.config.project,
        runId,
        fixtureId: randomUUID(),
        users: [],
        organizations: [],
        cleaned: false,
      };
      this.path = `.e2e-runs/${runId}/${this.manifest.fixtureId}.json`;
      this.persist();
    }
    this.prefix = `ff-e2e-${runId}-${this.manifest.fixtureId}`;
  }

  private persist() {
    mkdirSync(dirname(this.path), { recursive: true, mode: 0o700 });
    const temp = `${this.path}.tmp`;
    writeFileSync(temp, JSON.stringify(this.manifest, null, 2), {
      mode: 0o600,
    });
    renameSync(temp, this.path);
  }

  async verifyProject() {
    const checked = configuration();
    if (
      checked.project !== this.manifest.project ||
      checked.url !== this.config.url
    )
      throw new Error("Project identity changed; refusing fixture operations.");
    // UUID-specific Auth read validates the admin credential against the approved
    // project without listing or inspecting existing customer accounts.
    const { error: authError } = await this.client.auth.admin.getUserById(
      "00000000-0000-4000-8000-000000000000",
    );
    if (authError && authError.status !== 404)
      throw new Error("Isolated E2E admin credential validation failed.");
    if (this.schemaVerified) return;
    for (const table of [
      "organizations",
      "memberships",
      "organization_capabilities",
      "organization_capability_events",
      "operators",
      "operator_identity_events",
      "vehicle_assignments",
      "assets",
      "vehicle_profiles",
      "meters",
      "meter_entries",
      "meter_revisions",
      "maintenance_templates",
      "maintenance_assignments",
      "maintenance_revisions",
      "service_records",
      "service_revisions",
      "service_schedule_effects",
    ] as const) {
      const { error } = await this.client.from(table).select("*").limit(0);
      if (error)
        throw new Error(
          `Isolated E2E schema preflight failed for ${table}. Review/apply the existing migrations; E2E never applies them.`,
        );
    }
    const { error: invitationError } = await this.client
      .from("organization_invitations")
      .select(invitationColumns)
      .limit(0);
    if (invitationError)
      throw new Error("Isolated invitation schema preflight failed.");
    this.schemaVerified = true;
  }

  async user(label: string, confirmed = true): Promise<TestUser> {
    await this.verifyProject();
    const user = {
      id: randomUUID(),
      email: `ff-e2e-${this.manifest.runId.slice(0, 8)}-${this.manifest.fixtureId.slice(0, 8)}-${label}@example.com`,
      password: `Ff!${randomBytes(24).toString("base64url")}a9`,
    };
    this.manifest.users.push({ id: user.id, email: user.email });
    this.persist(); // Journal a chosen Auth UUID before its creation, including lost responses.
    const { data, error } = await this.client.auth.admin.createUser({
      ...user,
      email_confirm: confirmed,
      app_metadata: {
        fleetfalcon_e2e_run: this.manifest.runId,
        fleetfalcon_e2e_fixture: this.manifest.fixtureId,
      },
    });
    if (error || data.user?.id !== user.id)
      throw new Error(
        "Test account provisioning failed. See the recovery manifest; no credentials were logged.",
      );
    return user;
  }

  organizationIntent(owner: TestUser, label: string) {
    if (!this.manifest.users.some((user) => user.id === owner.id))
      throw new Error("Unknown fixture owner.");
    const organization = { name: `${this.prefix}-${label}`, ownerId: owner.id };
    this.manifest.organizations.push(organization);
    this.persist();
    return organization.name;
  }

  async registerOrganization(name: string, id: string) {
    const organization = this.manifest.organizations.find(
      (org) => org.name === name,
    );
    if (!organization || !uuid.test(id))
      throw new Error("Unrecognized fixture organization.");
    organization.id = id;
    this.persist();
    await this.verifyOrganization(organization);
  }

  private async verifyOrganization(organization: OrganizationRecord) {
    const { data, error } = await this.client
      .from("organizations")
      .select("id,name")
      .eq("name", organization.name);
    if (error || data.length > 1)
      throw new Error("Cannot uniquely identify fixture organization.");
    if (!data.length) return null;
    const org = data[0];
    if (organization.id && organization.id !== org.id)
      throw new Error("Fixture organization ID mismatch.");
    const { data: memberships, error: memberError } = await this.client
      .from("memberships")
      .select("user_id,role")
      .eq("organization_id", org.id);
    if (
      memberError ||
      (!this.manifest.deletionPlan &&
        !memberships.some(
          (m) => m.user_id === organization.ownerId && m.role === "owner",
        )) ||
      memberships.some(
        (m) => !this.manifest.users.some((user) => user.id === m.user_id),
      )
    )
      throw new Error(
        "Fixture ownership verification failed; refusing changes.",
      );
    organization.id = org.id;
    this.persist();
    return org.id;
  }

  async membership(
    organizationId: string,
    user: TestUser,
    role: "admin" | "read_only" | "driver",
    status: "active" | "revoked" = "active",
  ) {
    await this.verifyProject();
    const organization = this.manifest.organizations.find(
      (org) => org.id === organizationId,
    );
    if (
      !organization ||
      !this.manifest.users.some((item) => item.id === user.id)
    )
      throw new Error("Membership change is outside fixture scope.");
    await this.verifyOrganization(organization);
    const { error } = await this.client.from("memberships").upsert({
      organization_id: organizationId,
      user_id: user.id,
      role,
      status,
    });
    if (error) throw new Error("Fixture membership operation failed.");
  }

  invitationIntent(organizationId: string, recipient: TestUser) {
    if (
      this.manifest.deletionPlan ||
      !this.manifest.organizations.some((org) => org.id === organizationId) ||
      !this.manifest.users.some(
        (user) => user.id === recipient.id && user.email === recipient.email,
      )
    )
      throw new Error("Invitation is outside fixture scope.");
    this.manifest.invitationIntents ??= [];
    if (
      this.manifest.invitationIntents.some(
        (intent) =>
          intent.organizationId === organizationId &&
          intent.recipientId === recipient.id,
      )
    )
      throw new Error(
        "Invitation recipient already reserved for this fixture.",
      );
    this.manifest.invitationIntents.push({
      organizationId,
      recipientId: recipient.id,
    });
    this.persist(); // Record the intended recipient before a command can commit.
  }

  async invitationCredential(
    organizationId: string,
    issuer: TestUser,
    recipient: TestUser,
  ) {
    await this.verifyProject();
    const organization = this.manifest.organizations.find(
      (org) => org.id === organizationId,
    );
    if (
      !organization ||
      organization.ownerId !== issuer.id ||
      !this.manifest.users.some(
        (user) => user.id === issuer.id && user.email === issuer.email,
      ) ||
      !(await this.verifyOrganization(organization))
    )
      throw new Error("Invitation issuer is outside fixture scope.");
    this.invitationIntent(organizationId, recipient);

    // Mint through the normal authenticated RPC. Only this Node process holds
    // the one-time response used for browser redemption.
    const client = createClient<Database>(
      this.config.url,
      this.config.publishableKey,
      {
        auth: {
          persistSession: false,
          autoRefreshToken: false,
          detectSessionInUrl: false,
        },
      },
    );
    try {
      const { data: auth, error: authError } =
        await client.auth.signInWithPassword({
          email: issuer.email,
          password: issuer.password,
        });
      if (authError || auth.user?.id !== issuer.id) throw new Error();
      const { data, error } = await client.rpc("issue_invitation", {
        target_organization_id: organizationId,
        recipient_email: recipient.email,
        invitation_role: "read_only",
      });
      if (error || data?.length !== 1 || !/^[0-9a-f]{64}$/.test(data[0].token))
        throw new Error();
      return data[0].token;
    } catch {
      throw new Error("Unable to mint an isolated invitation fixture.");
    }
  }

  operatorIntent(organizationId: string, label: string) {
    const name = `${this.prefix}-${label}`;
    if (
      this.manifest.deletionPlan ||
      !this.manifest.organizations.some((org) => org.id === organizationId) ||
      this.manifest.operatorIntents?.some(
        (intent) =>
          intent.organizationId === organizationId && intent.name === name,
      )
    )
      throw new Error("Operator is outside fixture scope or already reserved.");
    this.manifest.operatorIntents ??= [];
    this.manifest.operatorIntents.push({ organizationId, name });
    this.persist();
    return name;
  }

  async registerOperator(organizationId: string, name: string) {
    await this.verifyProject();
    const intent = this.manifest.operatorIntents?.find(
      (item) => item.organizationId === organizationId && item.name === name,
    );
    if (!intent || intent.id || this.manifest.deletionPlan)
      throw new Error(
        "Operator is outside fixture scope or already registered.",
      );
    const { data, error } = await this.client
      .from("operators")
      .select("id")
      .eq("organization_id", organizationId)
      .eq("name", name)
      .single();
    if (error || !data || !uuid.test(data.id))
      throw new Error("Cannot uniquely identify fixture operator.");
    intent.id = data.id;
    this.persist();
    return data.id;
  }

  async confirmation(user: TestUser) {
    await this.verifyProject();
    if (!this.manifest.users.some((item) => item.id === user.id))
      throw new Error("Unknown test account.");
    const { data, error } = await this.client.auth.admin.generateLink({
      type: "signup",
      email: user.email,
      password: user.password,
    });
    if (error || data.user?.id !== user.id || !data.properties?.hashed_token)
      throw new Error(
        "Unable to generate a confirmation link for the test account.",
      );
    return `/auth/confirm?token_hash=${encodeURIComponent(data.properties.hashed_token)}&type=email`;
  }

  async cleanup() {
    if (this.manifest.cleaned) return;
    await this.verifyProject();
    const userIds = this.manifest.users.map((user) => user.id);
    // Validate the complete fixture before the first delete. A foreign membership
    // or foreign audit actor stops cleanup rather than risking unrelated data.
    for (const user of this.manifest.users) {
      const { data, error } = await this.client.auth.admin.getUserById(user.id);
      if (error?.status === 404) continue;
      if (
        error ||
        data.user?.email !== user.email ||
        data.user.app_metadata.fleetfalcon_e2e_run !== this.manifest.runId ||
        data.user.app_metadata.fleetfalcon_e2e_fixture !==
          this.manifest.fixtureId
      )
        throw new Error("Auth fixture identity mismatch; cleanup stopped.");
    }
    const orgIds: string[] = [];
    for (const organization of this.manifest.organizations) {
      const id = await this.verifyOrganization(organization);
      if (id) orgIds.push(id);
    }
    if (userIds.length) {
      const { data: memberships, error } = await this.client
        .from("memberships")
        .select("organization_id")
        .in("user_id", userIds);
      if (
        error ||
        memberships.some((member) => !orgIds.includes(member.organization_id))
      )
        throw new Error(
          "A test account has a membership outside this fixture; cleanup stopped.",
        );
    }
    if (userIds.length) {
      const {
        data: writtenEvents,
        error,
        count,
      } = await this.client
        .from("organization_capability_events")
        .select("organization_id", { count: "exact" })
        .in("actor_id", userIds);
      if (
        error ||
        count !== writtenEvents.length ||
        writtenEvents.some((event) => !orgIds.includes(event.organization_id))
      )
        throw new Error(
          "A test account has capability history outside this fixture; cleanup stopped.",
        );
    }
    if (orgIds.length) {
      const { data: assets, error } = await this.client
        .from("assets")
        .select("id,name")
        .in("organization_id", orgIds);
      if (error || assets.some((asset) => !asset.name.startsWith(this.prefix)))
        throw new Error(
          "Unexpected asset in fixture organization; cleanup stopped.",
        );
      const { data: meters, error: meterError } = await this.client
        .from("meters")
        .select("id,asset_id")
        .in("organization_id", orgIds);
      if (
        meterError ||
        meters.some(
          (meter) => !assets.some((asset) => asset.id === meter.asset_id),
        )
      )
        throw new Error(
          "Unexpected meter in fixture organization; cleanup stopped.",
        );
      const { data: entries, error: entryError } = await this.client
        .from("meter_entries")
        .select("id,actor_id,meter_id")
        .in("organization_id", orgIds);
      const { data: revisions, error: revisionError } = await this.client
        .from("meter_revisions")
        .select("id,actor_id,meter_id")
        .in("organization_id", orgIds);
      if (
        entryError ||
        revisionError ||
        [...entries, ...revisions].some(
          (row) =>
            !userIds.includes(row.actor_id) ||
            !meters.some((meter) => meter.id === row.meter_id),
        )
      )
        throw new Error("Unexpected meter audit evidence; cleanup stopped.");
      const { data: memberships, error: membershipError } = await this.client
        .from("memberships")
        .select("organization_id,user_id")
        .in("organization_id", orgIds);
      if (
        membershipError ||
        memberships.some((member) => !userIds.includes(member.user_id))
      )
        throw new Error("Unexpected membership; cleanup stopped.");
      const { data: templates, error: templateError } = await this.client
        .from("maintenance_templates")
        .select("id,updated_by")
        .in("organization_id", orgIds);
      const { data: assignments, error: assignmentError } = await this.client
        .from("maintenance_assignments")
        .select("id,asset_id,template_id,updated_by")
        .in("organization_id", orgIds);
      if (
        templateError ||
        assignmentError ||
        templates.some((row) => !userIds.includes(row.updated_by)) ||
        assignments.some(
          (row) =>
            !userIds.includes(row.updated_by) ||
            !assets.some((asset) => asset.id === row.asset_id) ||
            !templates.some((template) => template.id === row.template_id),
        )
      )
        throw new Error("Unexpected maintenance records; cleanup stopped.");
      const { data: services, error: serviceError } = await this.client
        .from("service_records")
        .select("id,asset_id,updated_by")
        .in("organization_id", orgIds);
      const { data: serviceRevisions, error: serviceRevisionError } =
        await this.client
          .from("service_revisions")
          .select("id,asset_id,service_id,actor_id")
          .in("organization_id", orgIds);
      const { data: serviceEffects, error: serviceEffectError } =
        await this.client
          .from("service_schedule_effects")
          .select("id,asset_id,service_id,revision_id,schedule_id")
          .in("organization_id", orgIds);
      if (
        serviceError ||
        serviceRevisionError ||
        serviceEffectError ||
        services.some(
          (row) =>
            !userIds.includes(row.updated_by) ||
            !assets.some((asset) => asset.id === row.asset_id),
        ) ||
        serviceRevisions.some(
          (row) =>
            !userIds.includes(row.actor_id) ||
            !services.some(
              (service) =>
                service.id === row.service_id &&
                service.asset_id === row.asset_id,
            ),
        ) ||
        serviceEffects.some(
          (row) =>
            !serviceRevisions.some(
              (revision) =>
                revision.id === row.revision_id &&
                revision.service_id === row.service_id &&
                revision.asset_id === row.asset_id,
            ) ||
            !assignments.some(
              (assignment) =>
                assignment.id === row.schedule_id &&
                assignment.asset_id === row.asset_id,
            ),
        )
      )
        throw new Error("Unexpected service history; cleanup stopped.");
      const { data: maintenanceRevisions, error: maintenanceRevisionError } =
        await this.client
          .from("maintenance_revisions")
          .select("id,organization_id,record_id,record_type,actor_id,snapshot")
          .in("organization_id", orgIds);
      const priorPlan = this.manifest.deletionPlan;
      // Recovery may already have deleted the source schedules/templates. Only
      // their previously verified IDs can establish ownership in that case.
      const templateIds =
        priorPlan?.templateIds ?? templates.map((row) => row.id);
      const assignmentIds =
        priorPlan?.assignmentIds ?? assignments.map((row) => row.id);
      if (
        maintenanceRevisionError ||
        maintenanceRevisions.some((row) => {
          const snapshot = row.snapshot;
          return (
            !Number.isSafeInteger(row.id) ||
            row.id < 1 ||
            !orgIds.includes(row.organization_id) ||
            !userIds.includes(row.actor_id) ||
            !(
              row.record_type === "template"
                ? templateIds
                : row.record_type === "schedule"
                  ? assignmentIds
                  : []
            ).includes(row.record_id) ||
            !snapshot ||
            typeof snapshot !== "object" ||
            Array.isArray(snapshot) ||
            snapshot.id !== row.record_id ||
            snapshot.organization_id !== row.organization_id
          );
        })
      )
        throw new Error(
          "Unexpected maintenance audit evidence; cleanup stopped.",
        );
      const {
        data: capabilityEvents,
        error: capabilityEventError,
        count,
      } = await this.client
        .from("organization_capability_events")
        .select("organization_id,version,capability_key,actor_id", {
          count: "exact",
        })
        .in("organization_id", orgIds);
      if (
        capabilityEventError ||
        count !== capabilityEvents.length ||
        capabilityEvents.some(
          (event) => !validCapabilityEvent(event, orgIds, userIds),
        )
      )
        throw new Error(
          "Unexpected or incomplete capability audit evidence; cleanup stopped.",
        );
      const {
        data: invitations,
        error: invitationError,
        count: invitationCount,
      } = await this.client
        .from("organization_invitations")
        .select(invitationColumns, { count: "exact" })
        .in("organization_id", orgIds);
      if (
        invitationError ||
        invitationCount !== invitations.length ||
        invitations.some(
          (row) =>
            !validInvitation(
              row,
              orgIds,
              this.manifest.users,
              this.manifest.invitationIntents ?? [],
            ),
        )
      )
        throw new Error(
          "Unexpected or incomplete invitation inventory; cleanup stopped.",
        );
      const {
        data: operators,
        error: operatorError,
        count: operatorCount,
      } = await this.client
        .from("operators")
        .select(operatorColumns, { count: "exact" })
        .in("organization_id", orgIds);
      const operatorIntents = this.manifest.operatorIntents ?? [];
      if (
        operatorError ||
        operatorCount !== operators.length ||
        operators.some(
          (row) => !validOperator(row, orgIds, userIds, operatorIntents),
        ) ||
        operatorIntents.some(
          (intent) =>
            !intent.id &&
            operators.filter(
              (row) =>
                row.organization_id === intent.organizationId &&
                row.name === intent.name,
            ).length > 1,
        )
      )
        throw new Error(
          "Unexpected or incomplete operator inventory; cleanup stopped.",
        );
      const {
        data: operatorEvents,
        error: eventError,
        count: eventCount,
      } = await this.client
        .from("operator_identity_events")
        .select(operatorEventColumns, { count: "exact" })
        .in("organization_id", orgIds);
      if (
        eventError ||
        eventCount !== operatorEvents.length ||
        operatorEvents.some(
          (row) => !validOperatorEvent(row, operators, userIds),
        )
      )
        throw new Error(
          "Unexpected or incomplete operator history; cleanup stopped.",
        );
      const { count: vehicleAssignmentCount, error: vehicleAssignmentError } =
        await this.client
          .from("vehicle_assignments")
          .select("id", { count: "exact", head: true })
          .in("organization_id", orgIds);
      if (vehicleAssignmentError || vehicleAssignmentCount !== 0)
        throw new Error("Unexpected vehicle assignments; cleanup stopped.");
      const inventory: DeletionPlan = {
        organizationIds: orgIds,
        capabilityEvents,
        invitations,
        operators,
        operatorEvents,
        assetIds: assets.map((row) => row.id),
        meterIds: meters.map((row) => row.id),
        entryIds: entries.map((row) => row.id),
        revisionIds: revisions.map((row) => row.id),
        templateIds: templates.map((row) => row.id),
        assignmentIds: assignments.map((row) => row.id),
        maintenanceRevisionIds: maintenanceRevisions.map((row) => row.id),
        serviceIds: services.map((row) => row.id),
        serviceRevisionIds: serviceRevisions.map((row) => row.id),
        serviceEffectIds: serviceEffects.map((row) => row.id),
        memberships,
      };
      if (this.manifest.deletionPlan) {
        const prior = this.manifest.deletionPlan;
        // An older plan has no authorized capability event identities.
        if (
          capabilityEvents.some(
            (event) =>
              !(prior.capabilityEvents ?? []).some((saved) =>
                sameCapabilityEvent(saved, event),
              ),
          )
        )
          throw new Error(
            "Capability audit changed after cleanup started; manual review required.",
          );
        if (
          invitations.some(
            (row) =>
              !(prior.invitations ?? []).some((saved) =>
                sameInvitation(saved, row),
              ),
          )
        )
          throw new Error(
            "Invitation changed after cleanup started; manual review required.",
          );
        if (
          operators.some(
            (row) =>
              !(prior.operators ?? []).some(
                (old) =>
                  old.id === row.id &&
                  old.organization_id === row.organization_id &&
                  old.name === row.name &&
                  old.member_user_id === row.member_user_id &&
                  old.archived_at === row.archived_at,
              ),
          ) ||
          operatorEvents.some(
            (row) =>
              !(prior.operatorEvents ?? []).some(
                (old) =>
                  old.id === row.id &&
                  old.organization_id === row.organization_id &&
                  old.operator_id === row.operator_id &&
                  old.actor_id === row.actor_id &&
                  old.previous_member_user_id === row.previous_member_user_id &&
                  old.new_member_user_id === row.new_member_user_id,
              ),
          )
        )
          throw new Error(
            "Operator inventory changed after cleanup started; manual review required.",
          );
        for (const key of [
          "organizationIds",
          "assetIds",
          "meterIds",
          "entryIds",
          "revisionIds",
          "templateIds",
          "assignmentIds",
          "serviceIds",
          "serviceRevisionIds",
          "serviceEffectIds",
        ] as const)
          if (
            (inventory[key] ?? []).some(
              (id) => !(prior[key] ?? []).includes(id),
            )
          )
            throw new Error(
              "Fixture changed after cleanup started; manual review required.",
            );
        if (
          memberships.some(
            (member) =>
              !prior.memberships.some(
                (old) =>
                  old.organization_id === member.organization_id &&
                  old.user_id === member.user_id,
              ),
          )
        )
          throw new Error(
            "Membership changed after cleanup started; manual review required.",
          );
        if (prior.maintenanceRevisionIds === undefined) {
          // Older plans omitted this dependency. Adopt only the audit rows
          // validated against their original source IDs and fixture actors above,
          // then persist the exact IDs before attempting any further deletion.
          prior.maintenanceRevisionIds = inventory.maintenanceRevisionIds;
          this.persist();
        } else if (
          inventory.maintenanceRevisionIds!.some(
            (id) => !prior.maintenanceRevisionIds!.includes(id),
          )
        ) {
          throw new Error(
            "Fixture changed after cleanup started; manual review required.",
          );
        }
      } else {
        this.manifest.deletionPlan = inventory;
        this.persist();
      }
      // Delete only snapshot IDs with the verified tenant predicate as a second
      // boundary. New or unrelated records are never swept up by recovery.
      const plan = this.manifest.deletionPlan;
      for (const event of operatorEvents) {
        const { error, count } = await this.client
          .from("operator_identity_events")
          .delete({ count: "exact" })
          .eq("id", event.id)
          .eq("organization_id", event.organization_id)
          .eq("operator_id", event.operator_id)
          .eq("actor_id", event.actor_id);
        if (error || count !== 1)
          throw new Error(
            "Exact operator history cleanup failed; retain manifest.",
          );
      }
      for (const row of operators) {
        const deletion = this.client
          .from("operators")
          .delete({ count: "exact" })
          .eq("id", row.id)
          .eq("organization_id", row.organization_id)
          .eq("name", row.name);
        for (const key of ["member_user_id", "archived_at"] as const) {
          const value = row[key];
          if (value === null) deletion.is(key, null);
          else deletion.eq(key, value);
        }
        const { error, count } = await deletion;
        if (error || count !== 1)
          throw new Error("Exact operator cleanup failed; retain manifest.");
      }
      for (const row of invitations) {
        // Validated against the durable plan above. Pin both identity and state
        // so a concurrent resend, cancellation or acceptance stops cleanup.
        const deletion = this.client
          .from("organization_invitations")
          .delete({ count: "exact" })
          .eq("id", row.id)
          .eq("organization_id", row.organization_id)
          .eq("email", row.email)
          .eq("issuer_id", row.issuer_id)
          .eq("generation", row.generation)
          .eq("expires_at", row.expires_at);
        for (const key of [
          "accepted_by",
          "accepted_at",
          "cancelled_at",
        ] as const) {
          const value = row[key];
          if (value === null) deletion.is(key, null);
          else deletion.eq(key, value);
        }
        const { error, count } = await deletion;
        if (error || count !== 1)
          throw new Error(
            "Exact invitation cleanup failed; retain manifest and retry cleanup.",
          );
      }
      for (const event of plan.capabilityEvents ?? []) {
        if (
          !capabilityEvents.some((current) =>
            sameCapabilityEvent(current, event),
          )
        )
          continue;
        const { error } = await this.client
          .from("organization_capability_events")
          .delete()
          .eq("organization_id", event.organization_id)
          .eq("version", event.version)
          .eq("capability_key", event.capability_key)
          .eq("actor_id", event.actor_id);
        if (error)
          throw new Error(
            `Capability audit cleanup failed; retain manifest. Database error ${error.code}: ${error.message}`,
          );
      }
      for (const [table, ids] of [
        ["service_schedule_effects", plan.serviceEffectIds ?? []],
        ["service_revisions", plan.serviceRevisionIds ?? []],
        ["service_records", plan.serviceIds ?? []],
        ["maintenance_revisions", plan.maintenanceRevisionIds ?? []],
        ["maintenance_assignments", plan.assignmentIds ?? []],
        ["maintenance_templates", plan.templateIds ?? []],
        ["meter_revisions", plan.revisionIds],
        ["meter_entries", plan.entryIds],
        ["meters", plan.meterIds],
      ] as const) {
        if (!ids.length) continue;
        const { error } = await this.client
          .from(table)
          .delete()
          .in("id", ids)
          .in("organization_id", orgIds);
        if (error)
          throw new Error(
            `Cleanup failed for ${table}; retain manifest and retry cleanup. Database error ${error.code}: ${error.message}`,
          );
      }
      if (plan.assetIds.length) {
        const { error: profileError } = await this.client
          .from("vehicle_profiles")
          .delete()
          .in("asset_id", plan.assetIds)
          .in("organization_id", orgIds);
        if (profileError)
          throw new Error(
            `Vehicle profile cleanup failed; retain manifest. Database error ${profileError.code}: ${profileError.message}`,
          );
        const { error: assetError } = await this.client
          .from("assets")
          .delete()
          .in("id", plan.assetIds)
          .in("organization_id", orgIds);
        if (assetError) {
          // A timed-out baseline can arrive after inventory/deletion. Report
          // surviving IDs, but never expand the saved plan or sweep new rows.
          const { data: remainingMeters, error: remainingError } =
            await this.client
              .from("meters")
              .select("id,asset_id")
              .in("asset_id", plan.assetIds)
              .in("organization_id", orgIds);
          const remaining = remainingError
            ? "Unable to inspect remaining meters."
            : `Remaining meters: ${JSON.stringify(remainingMeters?.map((meter) => ({ ...meter, inDeletionPlan: plan.meterIds.includes(meter.id) })) ?? [])}.`;
          throw new Error(
            `Asset cleanup failed; retain manifest. Database error ${assetError.code}: ${assetError.message}. ${remaining}`,
          );
        }
      }
      for (const member of plan.memberships) {
        const { error } = await this.client
          .from("memberships")
          .delete()
          .eq("organization_id", member.organization_id)
          .eq("user_id", member.user_id);
        if (error)
          throw new Error("Membership cleanup failed; retain manifest.");
      }
      const { error: organizationError } = await this.client
        .from("organizations")
        .delete()
        .in("id", orgIds);
      if (organizationError)
        throw new Error(
          `Organization cleanup failed; retain manifest. Database error ${organizationError.code}: ${organizationError.message}`,
        );
    }
    for (const user of this.manifest.users) {
      const { error } = await this.client.auth.admin.deleteUser(user.id);
      if (error && error.status !== 404)
        throw new Error("Test account cleanup failed; retain manifest.");
    }
    this.manifest.cleaned = true;
    this.persist();
  }
}

export function validManifest(value: unknown): value is Manifest {
  if (!value || typeof value !== "object") return false;
  const v = value as Record<string, unknown>;
  if (
    v.version !== 1 ||
    typeof v.project !== "string" ||
    !/^[a-z]{20}$/.test(v.project) ||
    typeof v.runId !== "string" ||
    !uuid.test(v.runId) ||
    typeof v.fixtureId !== "string" ||
    !uuid.test(v.fixtureId) ||
    typeof v.cleaned !== "boolean" ||
    !Array.isArray(v.users) ||
    !Array.isArray(v.organizations)
  )
    return false;
  const prefix = `ff-e2e-${v.runId}-${v.fixtureId}-`;
  const emailPrefix = `ff-e2e-${v.runId.slice(0, 8)}-${v.fixtureId.slice(0, 8)}-`;
  const users: string[] = [];
  const userRecords: UserRecord[] = [];
  const orgIds: string[] = [];
  for (const u of v.users) {
    if (
      !u ||
      typeof u !== "object" ||
      !("id" in u) ||
      typeof u.id !== "string" ||
      !uuid.test(u.id) ||
      !("email" in u) ||
      typeof u.email !== "string" ||
      !u.email.startsWith(emailPrefix) ||
      !u.email.endsWith("@example.com")
    )
      return false;
    users.push(u.id);
    userRecords.push({ id: u.id, email: u.email });
  }
  for (const o of v.organizations) {
    if (
      !o ||
      typeof o !== "object" ||
      !("name" in o) ||
      typeof o.name !== "string" ||
      !o.name.startsWith(prefix) ||
      !("ownerId" in o) ||
      typeof o.ownerId !== "string" ||
      !users.includes(o.ownerId)
    )
      return false;
    if ("id" in o) {
      if (typeof o.id !== "string" || !uuid.test(o.id)) return false;
      orgIds.push(o.id);
    }
  }
  const invitationIntents: InvitationIntent[] = [];
  if (v.invitationIntents !== undefined) {
    if (!Array.isArray(v.invitationIntents)) return false;
    for (const entry of v.invitationIntents) {
      if (
        !entry ||
        typeof entry !== "object" ||
        Object.keys(entry).length !== 2 ||
        !orgIds.includes(entry.organizationId) ||
        !users.includes(entry.recipientId)
      )
        return false;
      invitationIntents.push(entry);
    }
  }
  const operatorIntents: OperatorIntent[] = [];
  if (v.operatorIntents !== undefined) {
    if (!Array.isArray(v.operatorIntents)) return false;
    for (const intent of v.operatorIntents) {
      if (
        !intent ||
        typeof intent !== "object" ||
        !orgIds.includes(intent.organizationId) ||
        typeof intent.name !== "string" ||
        !intent.name.startsWith(prefix) ||
        (intent.id !== undefined &&
          (typeof intent.id !== "string" || !uuid.test(intent.id)))
      )
        return false;
      operatorIntents.push(intent);
    }
  }
  if (v.deletionPlan !== undefined) {
    const plan = v.deletionPlan;
    if (!plan || typeof plan !== "object") return false;
    for (const key of [
      "organizationIds",
      "assetIds",
      "meterIds",
      "entryIds",
      "revisionIds",
      "templateIds",
      "assignmentIds",
      "serviceIds",
      "serviceRevisionIds",
      "serviceEffectIds",
    ]) {
      const ids: unknown = Reflect.get(plan, key);
      // Older recovery manifests predate maintenance and service fixtures.
      if (
        [
          "templateIds",
          "assignmentIds",
          "serviceIds",
          "serviceRevisionIds",
          "serviceEffectIds",
        ].includes(key) &&
        ids === undefined
      )
        continue;
      if (
        !Array.isArray(ids) ||
        !ids.every((id) => typeof id === "string" && uuid.test(id))
      )
        return false;
      if (key === "organizationIds" && ids.some((id) => !orgIds.includes(id)))
        return false;
    }
    const maintenanceRevisionIds: unknown = Reflect.get(
      plan,
      "maintenanceRevisionIds",
    );
    if (
      maintenanceRevisionIds !== undefined &&
      (!Array.isArray(maintenanceRevisionIds) ||
        !maintenanceRevisionIds.every(
          (id) => typeof id === "number" && Number.isSafeInteger(id) && id > 0,
        ))
    )
      return false;
    const capabilityEvents: unknown = Reflect.get(plan, "capabilityEvents");
    const plannedOrganizations: unknown = Reflect.get(plan, "organizationIds");
    if (
      capabilityEvents !== undefined &&
      (!Array.isArray(capabilityEvents) ||
        !Array.isArray(plannedOrganizations) ||
        !capabilityEvents.every((event) =>
          validCapabilityEvent(event, plannedOrganizations, users),
        ))
    )
      return false;
    const invitations: unknown = Reflect.get(plan, "invitations");
    if (
      invitations !== undefined &&
      (!Array.isArray(invitations) ||
        !Array.isArray(plannedOrganizations) ||
        !invitations.every((row) =>
          validInvitation(
            row,
            plannedOrganizations,
            userRecords,
            invitationIntents,
          ),
        ))
    )
      return false;
    const operators: unknown = Reflect.get(plan, "operators");
    if (
      operators !== undefined &&
      (!Array.isArray(operators) ||
        !Array.isArray(plannedOrganizations) ||
        !operators.every((row) =>
          validOperator(row, plannedOrganizations, users, operatorIntents),
        ))
    )
      return false;
    const operatorEvents: unknown = Reflect.get(plan, "operatorEvents");
    if (
      operatorEvents !== undefined &&
      (!Array.isArray(operatorEvents) ||
        !Array.isArray(operators) ||
        !operatorEvents.every((row) =>
          validOperatorEvent(row, operators, users),
        ))
    )
      return false;
    const memberships: unknown = Reflect.get(plan, "memberships");
    if (
      !Array.isArray(memberships) ||
      memberships.some(
        (member) =>
          !member ||
          typeof member !== "object" ||
          !("organization_id" in member) ||
          !orgIds.includes(member.organization_id) ||
          !("user_id" in member) ||
          !users.includes(member.user_id),
      )
    )
      return false;
  }
  return true;
}
