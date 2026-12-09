import { beforeEach, expect, test, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  authorize: vi.fn(),
  rpc: vi.fn(),
  from: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("./people-service", () => ({ authorizePeople: mocks.authorize }));
import { changeOperator, loadOperators } from "./operator-service";
import { POST } from "@/app/api/organizations/[organizationId]/operators/route";

const org = "00000000-0000-4000-8000-000000000001";
const operator = "00000000-0000-4000-8000-000000000002";
const member = "00000000-0000-4000-8000-000000000003";
const scope = { target_organization_id: org };
const target = { ...scope, target_operator_id: operator };

beforeEach(() => {
  vi.resetAllMocks();
  mocks.authorize.mockResolvedValue({
    data: { role: "admin", db: { rpc: mocks.rpc, from: mocks.from } },
  });
  mocks.rpc.mockResolvedValue({ data: operator, error: null });
});

test.each([
  [
    { action: "create", name: " Driver A " },
    "save_operator",
    { ...scope, target_operator_id: null, operator_name: "Driver A" },
  ],
  [
    {
      action: "rename",
      name: "Driver B",
      reason: " Spelling ",
      operatorId: operator,
    },
    "save_operator",
    { ...target, operator_name: "Driver B", correction_reason: "Spelling" },
  ],
  [
    {
      action: "link",
      memberId: member,
      reason: "Matched account",
      operatorId: operator,
    },
    "set_operator_member",
    { ...target, target_user_id: member, correction_reason: "Matched account" },
  ],
  [
    {
      action: "link",
      memberId: null,
      reason: "Removed account",
      operatorId: operator,
    },
    "set_operator_member",
    { ...target, target_user_id: null, correction_reason: "Removed account" },
  ],
  [
    { action: "retire", reason: "Left the fleet", operatorId: operator },
    "archive_operator",
    { ...target, archive_reason: "Left the fleet" },
  ],
])("uses the authenticated RPC for %j", async (input, rpc, args) => {
  expect((await changeOperator(org, input)).status).toBe(200);
  expect(mocks.authorize).toHaveBeenCalledWith(org);
  expect(mocks.rpc).toHaveBeenCalledExactlyOnceWith(rpc, args);
  expect(mocks.from).not.toHaveBeenCalled();
});

test.each([
  { action: "create", name: " " },
  { action: "link", operatorId: operator, memberId: "invalid" },
  { action: "retire", operatorId: operator, reason: " " },
  {
    action: "rename",
    operatorId: operator,
    name: "New name",
    reason: "x".repeat(1001),
  },
])("rejects invalid commands before an RPC", async (input) => {
  expect((await changeOperator(org, input)).status).toBe(400);
  expect(mocks.rpc).not.toHaveBeenCalled();
});

test.each([
  ["23505", "link", 409, "already linked"],
  ["P0002", "link", 404, "active member"],
  ["P0002", "rename", 404, "no longer available"],
  ["22023", "rename", 400, "reason"],
  ["PT409", "retire", 409, "Close active vehicle assignments"],
  ["42501", "retire", 403, "unavailable"],
])(
  "maps database state %s to a user-facing error",
  async (code, action, status, message) => {
    mocks.rpc.mockResolvedValue({
      error: { code, message: "Private database detail" },
    });
    const result = await changeOperator(org, {
      operatorId: operator,
      action,
      name: "New name",
      memberId: member,
      ...(action === "retire" ? { reason: "Departed" } : {}),
    });
    expect(result.status).toBe(status);
    expect(result.error).toContain(message);
    expect(result.error).not.toContain("Private database detail");
  },
);

test("denied access never queries operator records or commands", async () => {
  mocks.authorize.mockResolvedValue({
    status: 404,
    error: "Organization management not found.",
  });
  expect((await loadOperators(org, operator)).status).toBe(404);
  expect(
    (await changeOperator(org, { action: "create", name: "Name" })).status,
  ).toBe(404);
  expect(mocks.from).not.toHaveBeenCalled();
  expect(mocks.rpc).not.toHaveBeenCalled();
});

function query(data: unknown) {
  return {
    select: vi.fn().mockReturnThis(),
    eq: vi.fn().mockReturnThis(),
    lt: vi.fn().mockReturnThis(),
    order: vi.fn().mockReturnThis(),
    limit: vi.fn().mockReturnThis(),
    then: (resolve: (value: unknown) => unknown) =>
      Promise.resolve({ data, error: null }).then(resolve),
  };
}

test("loads retired operator history only by verified tenant and operator, with a cursor", async () => {
  const retired = {
    id: operator,
    name: "Retired",
    archived_at: "2026-12-08",
    member_user_id: null,
  };
  const events = [
    {
      id: 12,
      action: "membership_revoked",
      actor_id: member,
      previous_member_user_id: member,
      new_member_user_id: null,
    },
  ];
  const operators = query([retired]);
  const history = query(events);
  mocks.rpc.mockResolvedValue({
    data: [
      {
        user_id: member,
        role: "driver",
        status: "revoked",
        email: "member@example.com",
        version: 2,
      },
    ],
  });
  mocks.from.mockReturnValueOnce(operators).mockReturnValueOnce(history);
  const result = await loadOperators(org, operator, 20);
  expect(operators.eq).toHaveBeenCalledExactlyOnceWith("organization_id", org);
  expect(history.eq.mock.calls).toEqual([
    ["organization_id", org],
    ["operator_id", operator],
  ]);
  expect(history.lt).toHaveBeenCalledExactlyOnceWith("id", 20);
  expect(result.data?.history).toEqual({
    operator: retired,
    events,
    nextBefore: undefined,
  });
  expect(result.data?.members[0]).not.toHaveProperty("version");
});

test("rejects a foreign history identifier and cross-origin mutations", async () => {
  mocks.rpc.mockResolvedValue({ data: [] });
  mocks.from.mockReturnValueOnce(query([]));
  expect((await loadOperators(org, operator)).status).toBe(404);
  expect(mocks.from).toHaveBeenCalledTimes(1);
  const response = await POST(
    new Request(`https://fleet.test/api/organizations/${org}/operators`, {
      method: "POST",
      headers: {
        origin: "https://foreign.test",
        "content-type": "application/json",
      },
      body: JSON.stringify({ action: "create", name: "Cross site" }),
    }),
    { params: Promise.resolve({ organizationId: org }) },
  );
  expect(response.status).toBe(403);
  expect(mocks.rpc).toHaveBeenCalledExactlyOnceWith(
    "organization_members",
    scope,
  );
});
