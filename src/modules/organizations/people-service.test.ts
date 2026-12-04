import { randomBytes } from "node:crypto";
import { beforeEach, expect, test, vi } from "vitest";

const db = vi.hoisted(() => ({
  getUser: vi.fn(),
  from: vi.fn(),
  rpc: vi.fn(),
  deliver: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({ ...db, auth: { getUser: db.getUser } }),
}));
vi.mock("./invitation-delivery", () => ({ deliverInvitation: db.deliver }));

import { changePeople, loadPeople } from "./people-service";
import { POST as accept } from "@/app/api/invitations/accept/route";

const org = "00000000-0000-0000-0000-000000000001";
const user = "00000000-0000-0000-0000-000000000002";
const invite = "00000000-0000-0000-0000-000000000003";
const expiration = "2026-12-10T10:00:00.000Z";

type QueryResult = { data: unknown; error: null };
function query(data: unknown) {
  const result: QueryResult = { data, error: null };
  const builder = {
    select: vi.fn().mockReturnThis(),
    eq: vi.fn().mockReturnThis(),
    order: vi.fn().mockResolvedValue(result),
    maybeSingle: vi.fn().mockResolvedValue(result),
  };
  return builder;
}

function membership(role: string | null) {
  const result = query(role ? { role } : null);
  db.from.mockReturnValueOnce(result);
  return result;
}

beforeEach(() => {
  vi.resetAllMocks();
  db.getUser.mockResolvedValue({ data: { user: { id: user } }, error: null });
  db.deliver.mockResolvedValue("disabled");
});

test.each(["driver", "read_only", null])(
  "membership %s cannot read or change people",
  async (role) => {
    const lookup = membership(role);
    membership(role);
    expect((await loadPeople(org)).status).toBe(404);
    expect((await changePeople(org, { action: "issue" })).status).toBe(404);
    expect(lookup.eq.mock.calls).toEqual([
      ["organization_id", org],
      ["user_id", user],
      ["status", "active"],
    ]);
    expect(db.rpc).not.toHaveBeenCalled();
  },
);

test("admins can read the directory and see RLS-filtered invitation states", async () => {
  membership("admin");
  db.rpc.mockResolvedValueOnce({ data: [], error: null });
  const rows = query([
    {
      id: invite,
      email: "driver@example.test",
      role: "driver",
      expires_at: "9999-12-31",
      accepted_at: null,
      cancelled_at: null,
    },
    {
      id: invite,
      expires_at: "2000-01-01",
      accepted_at: null,
      cancelled_at: null,
    },
    {
      id: invite,
      expires_at: "2000-01-01",
      accepted_at: null,
      cancelled_at: expiration,
    },
    {
      id: invite,
      expires_at: "2000-01-01",
      accepted_at: expiration,
      cancelled_at: null,
    },
  ]);
  db.from.mockReturnValueOnce(rows);
  const result = await loadPeople(org);
  expect(result.data?.invitations.map(({ state }) => state)).toEqual([
    "Pending",
    "Expired",
    "Cancelled",
    "Accepted",
  ]);
  expect(db.rpc).toHaveBeenCalledExactlyOnceWith("organization_members", {
    target_organization_id: org,
  });
  expect(rows.eq).toHaveBeenCalledWith("organization_id", org);
  expect(rows.select).toHaveBeenCalledWith(
    "id,email,role,expires_at,accepted_at,cancelled_at",
  );
});

test("admins cannot edit members or issue elevated invitations", async () => {
  membership("admin");
  membership("admin");
  expect(
    (await changePeople(org, { action: "revoke", userId: user, version: 1 }))
      .status,
  ).toBe(403);
  expect(
    (
      await changePeople(org, {
        action: "issue",
        email: "person@example.test",
        role: "owner",
      })
    ).status,
  ).toBe(403);
  expect(db.rpc).not.toHaveBeenCalled();
});

test.each(["set_role", "revoke", "reactivate"])(
  "owners use the versioned RPC to %s",
  async (action) => {
    membership("owner");
    db.rpc.mockResolvedValue({ data: 4, error: null });
    expect(
      (
        await changePeople(org, {
          action,
          userId: user,
          version: 3,
          ...(action === "revoke" ? {} : { role: "driver" }),
        })
      ).status,
    ).toBe(200);
    expect(db.rpc).toHaveBeenCalledExactlyOnceWith("change_membership", {
      target_organization_id: org,
      target_user_id: user,
      expected_version: 3,
      action,
      ...(action === "revoke" ? {} : { new_role: "driver" }),
    });
  },
);

test.each([
  [
    "Membership changed; reload before saving",
    "Membership changed. Refresh before saving.",
  ],
  ["The last active owner must remain", "The last active owner must remain."],
])(
  "membership conflict preserves an actionable message",
  async (message, expected) => {
    membership("owner");
    db.rpc.mockResolvedValue({ error: { code: "PT409", message } });
    expect(
      await changePeople(org, { action: "revoke", userId: user, version: 1 }),
    ).toEqual({ status: 409, error: expected });
  },
);

test.each([
  ["owner", "admin"],
  ["admin", "driver"],
])(
  "%s issues through the RPC and hands credentials only to the delivery adapter",
  async (actor, role) => {
    membership(actor);
    const token = randomBytes(32).toString("hex");
    db.rpc.mockResolvedValue({
      data: [{ invitation_id: invite, token, expires_at: expiration }],
      error: null,
    });
    const result = await changePeople(org, {
      action: "issue",
      email: " Person@Example.test ",
      role,
    });
    expect(db.rpc).toHaveBeenCalledExactlyOnceWith("issue_invitation", {
      target_organization_id: org,
      recipient_email: "person@example.test",
      invitation_role: role,
    });
    expect(db.deliver).toHaveBeenCalledOnce();
    expect(db.deliver.mock.calls[0][0].token === token).toBe(true);
    expect(result).toEqual({
      status: 200,
      data: { message: "Invitation saved. Email delivery is disabled." },
    });
  },
);

test("rotation uses the scoped recipient and cancellation does not deliver", async () => {
  membership("admin");
  const lookup = query({ email: "recipient@example.test" });
  db.from.mockReturnValueOnce(lookup);
  membership("admin");
  const token = randomBytes(32).toString("hex");
  db.rpc.mockResolvedValueOnce({
    data: [{ invitation_id: invite, token, expires_at: expiration }],
    error: null,
  });
  db.rpc.mockResolvedValueOnce({ error: null });
  expect(
    (
      await changePeople(org, {
        action: "resend",
        invitationId: invite,
        email: "untrusted@example.test",
      })
    ).status,
  ).toBe(200);
  expect(
    (await changePeople(org, { action: "cancel", invitationId: invite }))
      .status,
  ).toBe(200);
  expect(lookup.eq.mock.calls).toEqual([
    ["organization_id", org],
    ["id", invite],
  ]);
  expect(db.rpc.mock.calls).toEqual([
    [
      "resend_invitation",
      { target_organization_id: org, target_invitation_id: invite },
    ],
    [
      "cancel_invitation",
      { target_organization_id: org, target_invitation_id: invite },
    ],
  ]);
  expect(db.deliver).toHaveBeenCalledOnce();
  expect(db.deliver.mock.calls[0][0].email).toBe("recipient@example.test");
});

test("delivery failure after issuance keeps provider details and credentials private", async () => {
  membership("owner");
  const token = randomBytes(32).toString("hex");
  db.rpc.mockResolvedValue({
    data: [{ invitation_id: invite, token, expires_at: expiration }],
    error: null,
  });
  db.deliver.mockRejectedValue(new Error("Provider request failed"));
  const errorLog = vi
    .spyOn(console, "error")
    .mockImplementation(() => undefined);
  try {
    const result = await changePeople(org, {
      action: "issue",
      email: "person@example.test",
      role: "driver",
    });
    expect(JSON.stringify(result).includes(token)).toBe(false);
    expect(result.data?.message).toContain("Delivery could not be confirmed");
    expect(errorLog).not.toHaveBeenCalled();
  } finally {
    errorLog.mockRestore();
  }
});

function redemption(body: object, origin = "https://fleet.example.test") {
  return accept(
    new Request("https://fleet.example.test/api/invitations/accept", {
      method: "POST",
      headers: { "Content-Type": "application/json", origin },
      body: JSON.stringify(body),
    }),
  );
}

test("acceptance rejects foreign origins and anonymous requests before calling the RPC", async () => {
  expect((await redemption({}, "https://other.example.test")).status).toBe(403);
  expect(db.getUser).not.toHaveBeenCalled();
  db.getUser.mockResolvedValue({ data: { user: null }, error: null });
  expect((await redemption({})).status).toBe(401);
  expect(db.rpc).not.toHaveBeenCalled();
});

test("acceptance trusts only the RPC, hides rejection details, and redirects to the joined organization", async () => {
  const token = randomBytes(32).toString("hex");
  db.rpc.mockResolvedValueOnce({
    error: { code: "42501", message: "Untrusted provider detail" },
  });
  db.rpc.mockResolvedValueOnce({ data: org, error: null });
  const rejected = await redemption({ token });
  expect(rejected.status).toBe(403);
  expect(await rejected.json()).toEqual({
    error: expect.stringContaining("different confirmed email"),
  });
  const accepted = await redemption({
    token,
    email: "untrusted@example.test",
    organizationId: invite,
  });
  expect(accepted.headers.get("cache-control")).toBe("private, no-store");
  expect(await accepted.json()).toEqual({
    path: `/organizations#organization-${org}`,
  });
  expect(
    db.rpc.mock.calls.map(([name, args]) => [
      name,
      Object.keys(args),
      args.token === token,
    ]),
  ).toEqual([
    ["accept_invitation", ["token"], true],
    ["accept_invitation", ["token"], true],
  ]);
});
