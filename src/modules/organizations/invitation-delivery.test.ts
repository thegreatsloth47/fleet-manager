import { expect, test, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { deliverInvitation } from "./invitation-delivery";

test("the production adapter is disabled even when a provider key is configured", async () => {
  vi.stubEnv("RESEND_API_KEY", "unit-test-placeholder");
  const request = vi.spyOn(globalThis, "fetch");
  try {
    await expect(
      deliverInvitation({
        email: "recipient@example.test",
        token: "synthetic",
        expiresAt: "2026-12-10T10:00:00Z",
      }),
    ).resolves.toBe("disabled");
    expect(request).not.toHaveBeenCalled();
  } finally {
    request.mockRestore();
    vi.unstubAllEnvs();
  }
});
