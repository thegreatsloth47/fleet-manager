import { beforeEach, expect, test, vi } from "vitest";
const mocks = vi.hoisted(() => ({
  from: vi.fn(),
  getUser: vi.fn(),
  deleteUser: vi.fn(),
  read: vi.fn(),
  write: vi.fn(),
  rename: vi.fn(),
}));
vi.mock("node:fs", () => ({
  mkdirSync: vi.fn(),
  readFileSync: mocks.read,
  writeFileSync: mocks.write,
  renameSync: mocks.rename,
}));
vi.mock("./environment.mjs", () => ({
  configuration: () => ({
    project: "abcdefghijklmnopqrst",
    url: "https://abcdefghijklmnopqrst.supabase.co",
    adminKey: "test-only",
  }),
}));
vi.mock("@supabase/supabase-js", () => ({
  createClient: () => ({
    from: mocks.from,
    auth: {
      admin: { getUserById: mocks.getUser, deleteUser: mocks.deleteUser },
    },
  }),
}));
import { Fixtures, validManifest } from "./admin";
const id = (n: number) =>
  `aaaaaaaa-aaaa-4aaa-8aaa-${String(n).padStart(12, "0")}`;
const runId = id(1),
  fixtureId = id(2),
  userId = id(3),
  orgId = id(4),
  assetId = id(5);
const prefix = `ff-e2e-${runId}-${fixtureId}`;
const email = `ff-e2e-${runId.slice(0, 8)}-${fixtureId.slice(0, 8)}-owner@example.com`;
const path = "/tmp/mock-recovery.json";
let files: Record<string, string>;
let rows: Record<string, Record<string, unknown>[]>;
let failedTable: string | undefined;
let lateMeter = false;
const deletes: { table: string; filters: [string, unknown][] }[] = [];
beforeEach(() => {
  vi.resetAllMocks();
  failedTable = undefined;
  lateMeter = false;
  deletes.length = 0;
  files = {
    [path]: JSON.stringify(
      {
        version: 1,
        project: "abcdefghijklmnopqrst",
        runId,
        fixtureId,
        users: [{ id: userId, email }],
        organizations: [
          { id: orgId, name: `${prefix}-organization`, ownerId: userId },
        ],
        cleaned: false,
      },
      null,
      2,
    ),
  };
  mocks.read.mockImplementation((name: string) => files[name]);
  mocks.write.mockImplementation((name: string, value: string) => {
    files[name] = value;
  });
  mocks.rename.mockImplementation((source: string, target: string) => {
    files[target] = files[source];
  });
  mocks.getUser.mockImplementation(async (requested: string) =>
    requested === userId
      ? {
          data: {
            user: {
              email,
              app_metadata: {
                fleetfalcon_e2e_run: runId,
                fleetfalcon_e2e_fixture: fixtureId,
              },
            },
          },
          error: null,
        }
      : { data: { user: null }, error: { status: 404 } },
  );
  mocks.deleteUser.mockResolvedValue({ error: null });
  rows = {
    organization_capability_events: [],
    organizations: [{ id: orgId, name: `${prefix}-organization` }],
    memberships: [{ organization_id: orgId, user_id: userId, role: "owner" }],
    assets: [{ id: assetId, name: `${prefix}-vehicle` }],
    vehicle_profiles: [{ asset_id: assetId }],
    meters: [{ id: id(6), asset_id: assetId }],
    meter_entries: [{ id: id(7), meter_id: id(6), actor_id: userId }],
    meter_revisions: [{ id: id(8), meter_id: id(6), actor_id: userId }],
    maintenance_templates: [{ id: id(9), updated_by: userId }],
    maintenance_assignments: [
      { id: id(10), asset_id: assetId, template_id: id(9), updated_by: userId },
    ],
    maintenance_revisions: [
      {
        id: 14,
        organization_id: orgId,
        record_type: "schedule",
        record_id: id(10),
        actor_id: userId,
        snapshot: { id: id(10), organization_id: orgId },
      },
    ],
    service_records: [{ id: id(11), asset_id: assetId, updated_by: userId }],
    service_revisions: [
      { id: id(12), asset_id: assetId, service_id: id(11), actor_id: userId },
    ],
    service_schedule_effects: [
      {
        id: id(13),
        asset_id: assetId,
        service_id: id(11),
        revision_id: id(12),
        schedule_id: id(10),
      },
    ],
  };
  mocks.from.mockImplementation((table: string) => {
    let deleting = false,
      preflight = false;
    const filters: [string, unknown][] = [];
    const query = {
      select: vi.fn().mockReturnThis(),
      eq: (key: string, value: unknown) => {
        filters.push([key, value]);
        return query;
      },
      in: (key: string, value: unknown) => {
        filters.push([key, value]);
        return query;
      },
      limit: () => {
        preflight = true;
        return query;
      },
      delete: () => {
        deleting = true;
        return query;
      },
      then: (resolve: (value: unknown) => unknown) => {
        if (deleting) {
          deletes.push({ table, filters });
          if (table === failedTable)
            return Promise.resolve({
              data: null,
              error: {
                code: "23503",
                message:
                  'update or delete on table "assets" violates foreign key constraint "example_asset_fkey" on table "example_dependency"',
              },
            }).then(resolve);
          if (table === "organization_capability_events") {
            rows[table] = rows[table].filter(
              (row) => !filters.every(([key, value]) => row[key] === value),
            );
          } else rows[table] = [];
          if (table === "meters" && lateMeter)
            rows.meters = [{ id: id(98), asset_id: assetId }];
        }
        return Promise.resolve({
          data: preflight ? [] : rows[table],
          count: preflight ? 0 : rows[table]?.length,
          error: null,
        }).then(resolve);
      },
    };
    return query;
  });
});
test("service dependencies are deleted before schedules, meters and assets, using exact IDs and tenant scopes", async () => {
  await new Fixtures(runId, path).cleanup();
  expect(deletes.map((d) => d.table)).toEqual([
    "service_schedule_effects",
    "service_revisions",
    "service_records",
    "maintenance_revisions",
    "maintenance_assignments",
    "maintenance_templates",
    "meter_revisions",
    "meter_entries",
    "meters",
    "vehicle_profiles",
    "assets",
    "memberships",
    "organizations",
  ]);
  for (const deletion of deletes.slice(0, 11)) {
    expect(deletion.filters).toContainEqual(["organization_id", [orgId]]);
    expect(
      deletion.filters.some(
        ([key, ids]) =>
          ["id", "asset_id"].includes(key) &&
          Array.isArray(ids) &&
          ids.length === 1,
      ),
    ).toBe(true);
  }
  expect(JSON.parse(files[path]).cleaned).toBe(true);
});
test("asset failure reports the database code and dependency, preserves the recovery plan, and safely resumes", async () => {
  failedTable = "assets";
  await expect(new Fixtures(runId, path).cleanup()).rejects.toThrow(
    'Asset cleanup failed; retain manifest. Database error 23503: update or delete on table "assets" violates foreign key constraint "example_asset_fkey" on table "example_dependency"',
  );
  const failed = JSON.parse(files[path]);
  expect(failed.cleaned).toBe(false);
  expect(failed.deletionPlan.serviceEffectIds).toEqual([id(13)]);
  expect(failed.deletionPlan.assetIds).toEqual([assetId]);
  expect(mocks.deleteUser).not.toHaveBeenCalled();
  expect(rows.memberships).toHaveLength(1);
  failedTable = undefined;
  await new Fixtures(runId, path).cleanup();
  const recovered = JSON.parse(files[path]);
  expect(recovered.deletionPlan).toEqual(failed.deletionPlan);
  expect(recovered.cleaned).toBe(true);
});
test("unexpected audit actor stops cleanup before any deletion", async () => {
  rows.service_revisions[0].actor_id = id(99);
  await expect(new Fixtures(runId, path).cleanup()).rejects.toThrow(
    "Unexpected service history",
  );
  expect(deletes).toEqual([]);
  expect(JSON.parse(files[path]).cleaned).toBe(false);
});
test("new rows after a failed cleanup are not swept into its original deletion plan", async () => {
  failedTable = "assets";
  await expect(new Fixtures(runId, path).cleanup()).rejects.toThrow(
    "Asset cleanup failed",
  );
  const original = JSON.parse(files[path]).deletionPlan;
  rows.assets.push({ id: id(99), name: `${prefix}-later-vehicle` });
  deletes.length = 0;
  await expect(new Fixtures(runId, path).cleanup()).rejects.toThrow(
    "Fixture changed after cleanup started",
  );
  expect(deletes).toEqual([]);
  expect(JSON.parse(files[path]).deletionPlan).toEqual(original);
});

test("a late baseline meter is reported without extending the exact-ID deletion plan", async () => {
  failedTable = "assets";
  lateMeter = true;
  await expect(new Fixtures(runId, path).cleanup()).rejects.toThrow(
    `"id":"${id(98)}","asset_id":"${assetId}","inDeletionPlan":false`,
  );
  const saved = JSON.parse(files[path]);
  expect(saved.deletionPlan.meterIds).toEqual([id(6)]);
  expect(saved.cleaned).toBe(false);
  expect(rows.meters).toEqual([{ id: id(98), asset_id: assetId }]);
  expect(deletes.filter((d) => d.table === "meters")).toEqual([
    {
      table: "meters",
      filters: [
        ["id", [id(6)]],
        ["organization_id", [orgId]],
      ],
    },
  ]);
  expect(mocks.deleteUser).not.toHaveBeenCalled();
});

test("old interrupted plans recover orphaned maintenance audit rows using saved source IDs", async () => {
  failedTable = "organizations";
  await expect(new Fixtures(runId, path).cleanup()).rejects.toThrow(
    "Organization cleanup failed; retain manifest. Database error 23503",
  );
  const manifest = JSON.parse(files[path]);
  delete manifest.deletionPlan.maintenanceRevisionIds;
  files[path] = JSON.stringify(manifest);
  rows.maintenance_revisions = [
    {
      id: 14,
      organization_id: orgId,
      record_type: "schedule",
      record_id: id(10),
      actor_id: userId,
      snapshot: { id: id(10), organization_id: orgId },
    },
  ];
  expect(rows.maintenance_assignments).toEqual([]);
  expect(rows.memberships).toEqual([]);
  failedTable = undefined;
  deletes.length = 0;
  await new Fixtures(runId, path).cleanup();
  expect(JSON.parse(files[path]).deletionPlan.maintenanceRevisionIds).toEqual([
    14,
  ]);
  expect(JSON.parse(files[path]).cleaned).toBe(true);
  expect(
    deletes.find((d) => d.table === "maintenance_revisions")?.filters,
  ).toEqual([
    ["id", [14]],
    ["organization_id", [orgId]],
  ]);
});

test.each(["actor", "source", "snapshot", "tenant"])(
  "unexpected maintenance audit %s stops cleanup before deletion",
  async (kind) => {
    const row = rows.maintenance_revisions[0];
    if (kind === "actor") row.actor_id = id(99);
    if (kind === "source") row.record_id = id(99);
    if (kind === "snapshot")
      row.snapshot = { id: id(99), organization_id: orgId };
    if (kind === "tenant") row.organization_id = id(99);
    await expect(new Fixtures(runId, path).cleanup()).rejects.toThrow(
      "Unexpected maintenance audit evidence",
    );
    expect(deletes).toEqual([]);
  },
);

test("maintenance audit rows arriving after a saved plan are never swept into recovery", async () => {
  failedTable = "maintenance_revisions";
  await expect(new Fixtures(runId, path).cleanup()).rejects.toThrow(
    "Cleanup failed for maintenance_revisions",
  );
  const original = JSON.parse(files[path]).deletionPlan;
  rows.maintenance_revisions.push({ ...rows.maintenance_revisions[0], id: 15 });
  deletes.length = 0;
  await expect(new Fixtures(runId, path).cleanup()).rejects.toThrow(
    "Fixture changed after cleanup started",
  );
  expect(deletes).toEqual([]);
  expect(JSON.parse(files[path]).deletionPlan).toEqual(original);
});

test("maintenance audit recovery IDs must be positive safe integers", async () => {
  failedTable = "maintenance_revisions";
  await expect(new Fixtures(runId, path).cleanup()).rejects.toThrow(
    "Cleanup failed",
  );
  const manifest = JSON.parse(files[path]);
  expect(validManifest(manifest)).toBe(true);
  for (const value of [
    ["14"],
    [-1],
    [1.5],
    [Number.MAX_SAFE_INTEGER + 1],
    null,
  ]) {
    expect(
      validManifest({
        ...manifest,
        deletionPlan: {
          ...manifest.deletionPlan,
          maintenanceRevisionIds: value,
        },
      }),
    ).toBe(false);
  }
});

const auditEvent = {
  organization_id: orgId,
  version: 1,
  capability_key: "service",
  actor_id: userId,
};

test("removes only snapshotted capability events before deleting the fixture organization and user", async () => {
  rows.organization_capability_events = [
    auditEvent,
    { ...auditEvent, capability_key: "maintenance" },
  ];
  await new Fixtures(runId, path).cleanup();
  const auditDeletes = deletes.filter(
    (entry) => entry.table === "organization_capability_events",
  );
  expect(auditDeletes).toHaveLength(2);
  expect(auditDeletes[0].filters).toEqual(Object.entries(auditEvent));
  expect(auditDeletes[1].filters).toEqual(
    Object.entries({ ...auditEvent, capability_key: "maintenance" }),
  );
  expect(deletes[0].table).toBe("organization_capability_events");
  expect(rows.organization_capability_events).toEqual([]);
  expect(mocks.deleteUser).toHaveBeenCalledWith(userId);
  expect(JSON.parse(files[path]).cleaned).toBe(true);
});

test("foreign capability actors and events outside the fixture stop cleanup before deletion", async () => {
  rows.organization_capability_events = [
    { ...auditEvent, organization_id: id(99) },
  ];
  await expect(new Fixtures(runId, path).cleanup()).rejects.toThrow(
    "capability history outside this fixture",
  );
  rows.organization_capability_events = [{ ...auditEvent, actor_id: id(99) }];
  await expect(new Fixtures(runId, path).cleanup()).rejects.toThrow(
    "capability audit evidence",
  );
  expect(deletes).toEqual([]);
});

test("permission failure retains the exact capability cleanup plan and rejects late events", async () => {
  rows.organization_capability_events = [auditEvent];
  failedTable = "organization_capability_events";
  await expect(new Fixtures(runId, path).cleanup()).rejects.toThrow(
    "Capability audit cleanup failed",
  );
  expect(deletes.map(({ table }) => table)).toEqual([
    "organization_capability_events",
  ]);
  const manifest = JSON.parse(files[path]);
  expect(manifest.deletionPlan.capabilityEvents).toEqual([auditEvent]);
  expect(validManifest(manifest)).toBe(true);
  expect(
    validManifest({
      ...manifest,
      deletionPlan: {
        ...manifest.deletionPlan,
        capabilityEvents: [{ ...auditEvent, actor_id: id(99) }],
      },
    }),
  ).toBe(false);
  expect(mocks.deleteUser).not.toHaveBeenCalled();
  rows.organization_capability_events.push({ ...auditEvent, version: 2 });
  deletes.length = 0;
  await expect(new Fixtures(runId, path).cleanup()).rejects.toThrow(
    "Capability audit changed after cleanup started",
  );
  expect(deletes).toEqual([]);
});
