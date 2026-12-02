import { expect, test, vi } from "vitest";

const save = vi.hoisted(() => vi.fn());
vi.mock("@/modules/organizations/capability-service", () => ({
  saveOrganizationCapabilities: save,
}));
import { POST } from "./route";

test("rejects cross-origin settings writes before invoking the configuration service", async () => {
  const path = "https://fleet.example/api/organizations/tenant/capabilities";
  const response = await POST(
    new Request(path, {
      method: "POST",
      headers: {
        Origin: "https://other.example",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        expected_version: 0,
        changes: { service: false },
      }),
    }),
    { params: Promise.resolve({ organizationId: "tenant" }) },
  );
  expect(response.status).toBe(403);
  expect(save).not.toHaveBeenCalled();
});
