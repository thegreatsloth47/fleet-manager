import { beforeEach, expect, test, vi } from "vitest";

const mocks = vi.hoisted(() => ({ authorize: vi.fn(), rpc: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/modules/assets/access", () => ({
  authorizeVehicles: mocks.authorize,
}));

import {
  getOrganizationCapabilitySettings,
  saveOrganizationCapabilities,
} from "./capability-service";

const org = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const input = {
  expected_version: 2,
  changes: { meters: false, maintenance: false },
};
beforeEach(() => {
  vi.resetAllMocks();
  mocks.authorize.mockResolvedValue({
    status: 200,
    data: { supabase: { rpc: mocks.rpc }, canManage: true },
  });
});

test("sends a versioned batch through the authorized, tenant-scoped RPC", async () => {
  mocks.rpc.mockResolvedValue({ data: 3, error: null });
  expect(await saveOrganizationCapabilities(org, input)).toEqual({
    status: 200,
    data: { version: 3 },
  });
  expect(mocks.authorize).toHaveBeenCalledWith(org, true);
  expect(mocks.rpc).toHaveBeenCalledWith("save_organization_capabilities", {
    target_organization_id: org,
    ...input,
  });
});

test.each([401, 403, 404])(
  "denial %s prevents settings writes",
  async (status) => {
    mocks.authorize.mockResolvedValue({ status, error: "Denied" });
    expect((await saveOrganizationCapabilities(org, input)).status).toBe(
      status,
    );
    expect(mocks.rpc).not.toHaveBeenCalled();
  },
);

test.each([
  null,
  {},
  { ...input, expected_version: -1 },
  { ...input, changes: { issues: true } },
  { ...input, changes: { meters: "false" } },
])("rejects invalid settings body %j before the write RPC", async (body) => {
  expect((await saveOrganizationCapabilities(org, body)).status).toBe(400);
  expect(mocks.rpc).not.toHaveBeenCalled();
});

test.each([
  ["PT409", 409],
  ["23514", 400],
  ["42501", 403],
  ["55000", 500],
])(
  "maps RPC error %s without exposing database details",
  async (code, status) => {
    mocks.rpc.mockResolvedValue({
      data: null,
      error: { code, message: "private SQL" },
    });
    const result = await saveOrganizationCapabilities(org, input);
    expect(result.status).toBe(status);
    expect(result.error).not.toContain("private SQL");
  },
);

test("an archived organization snapshot is read-only even to managers", async () => {
  const settings = {
    active: false,
    version: 3,
    meters: false,
    maintenance: false,
    service: true,
  };
  mocks.rpc.mockResolvedValue({ data: [settings], error: null });
  expect((await getOrganizationCapabilitySettings(org)).data).toEqual({
    settings,
    canManage: false,
  });
});

test("missing settings do not fall back to enabled defaults", async () => {
  mocks.rpc.mockResolvedValue({ data: [], error: null });
  expect((await getOrganizationCapabilitySettings(org)).status).toBe(500);
});
