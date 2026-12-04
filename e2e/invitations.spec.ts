import { browserBaseURL } from "./environment.mjs";
import {
  createOrganization,
  expect,
  organizationPath,
  signIn,
  test,
} from "./fixtures";

// This file exercises credential transport. Keep all automatic captures off,
// including on failure or when the test is run from a local CLI.
test.use({ screenshot: "off", trace: "off", video: "off" });

test("owners issue, rotate and cancel invitations while admins can issue allowed roles", async ({
  page,
  fixtures,
}) => {
  test.setTimeout(180_000);
  const owner = await fixtures.user("invite-owner");
  const admin = await fixtures.user("invite-admin");
  const cancelled = await fixtures.user("invite-cancelled");
  const pending = await fixtures.user("invite-pending");
  await signIn(page, owner);
  const org = await createOrganization(page, fixtures, owner);
  await fixtures.membership(org, admin, "admin");
  const membersPath = `${organizationPath(org)}/members`;

  fixtures.invitationIntent(org, cancelled);
  await page.goto(membersPath);
  const create = page.getByRole("form", { name: "Create invitation" });
  await create
    .getByRole("textbox", { name: "Recipient email" })
    .fill(cancelled.email);
  await create
    .getByRole("combobox", { name: "Invitation role" })
    .selectOption("owner");
  await create.getByRole("button", { name: "Create invitation" }).click();
  const invite = page.getByRole("listitem").filter({
    has: page.getByRole("heading", { name: cancelled.email, exact: true }),
  });
  await expect(invite.getByText("Owner · Pending")).toBeVisible();
  await expect(page.getByRole("main").getByRole("status")).toHaveText(
    "Invitation saved. Email delivery is disabled.",
  );

  const expiration = invite.locator("time");
  const firstExpiry = await expiration.getAttribute("datetime");
  if (!firstExpiry) throw new Error("Missing invitation expiration.");
  await invite.getByRole("button", { name: "Resend invitation" }).click();
  await expect(expiration).not.toHaveAttribute("datetime", firstExpiry);
  await invite.getByRole("button", { name: "Cancel invitation" }).click();
  await expect(invite.getByText("Owner · Cancelled")).toBeVisible();
  await expect(invite.getByRole("button")).toHaveCount(0);

  fixtures.invitationIntent(org, pending);
  await signIn(page, admin);
  await page.goto(membersPath);
  await expect(invite).toHaveCount(0);
  await create
    .getByRole("textbox", { name: "Recipient email" })
    .fill(pending.email);
  await create
    .getByRole("combobox", { name: "Invitation role" })
    .selectOption("driver");
  await create.getByRole("button", { name: "Create invitation" }).click();
  await expect(
    page
      .getByRole("listitem")
      .filter({
        has: page.getByRole("heading", { name: pending.email, exact: true }),
      })
      .getByText("Driver · Pending"),
  ).toBeVisible();
});

test("confirmed-email invite redemption rejects the wrong account and replay", async ({
  page,
  fixtures,
}) => {
  test.setTimeout(180_000);
  const owner = await fixtures.user("redeem-owner");
  const recipient = await fixtures.user("redeem-recipient");
  const wrongUser = await fixtures.user("redeem-wrong-user");
  await signIn(page, owner);
  const org = await createOrganization(page, fixtures, owner);
  const token = await fixtures.invitationCredential(org, owner, recipient);

  // Give the browser only a public marker. At the real same-origin POST,
  // forward the credential from the Node process with the browser's session.
  const marker = "0".repeat(64);
  const acceptanceEndpoint = new URL("/api/invitations/accept", browserBaseURL);
  await page.route(acceptanceEndpoint.href, async (route) => {
    try {
      const request = route.request();
      if (
        request.method() !== "POST" ||
        request.postDataJSON()?.token !== marker
      ) {
        await route.abort();
        return;
      }
      const headers = await request.allHeaders();
      if (headers.origin !== acceptanceEndpoint.origin) {
        await route.abort();
        return;
      }
      const response = await fetch(acceptanceEndpoint, {
        method: "POST",
        headers: {
          origin: headers.origin,
          cookie: headers.cookie ?? "",
          "content-type": "application/json",
        },
        body: JSON.stringify({ token }),
        redirect: "error",
        signal: AbortSignal.timeout(15_000),
      });
      const body = await response.text();
      if (body.includes(token)) throw new Error();
      await route.fulfill({
        status: response.status,
        contentType: "application/json",
        body,
      });
    } catch {
      // Keep request diagnostics out of Playwright output.
      await route.abort();
    }
  });

  async function accept() {
    await page.goto(`/invitations/accept#${marker}`);
    await expect(page).toHaveURL(/\/invitations\/accept$/);
    await page
      .getByRole("button", { name: "Accept invitation", exact: true })
      .click();
  }
  const alert = page.getByRole("main").getByRole("alert");

  await signIn(page, wrongUser);
  await accept();
  await expect(alert).toContainText("This invitation is unavailable.");
  await page.goto("/organizations");
  await expect(page.getByRole("link", { name: "Vehicles" })).toHaveCount(0);

  await signIn(page, recipient);
  await accept();
  await expect(page).toHaveURL(`/organizations#organization-${org}`);
  await expect(
    page.getByRole("link", { name: "Vehicles", exact: true }),
  ).toBeVisible();
  await accept();
  await expect(alert).toContainText("This invitation is unavailable.");

  await signIn(page, owner);
  await page.goto(`${organizationPath(org)}/members`);
  await expect(
    page
      .getByRole("region", { name: "Invitations" })
      .getByText("Read-only · Accepted"),
  ).toBeVisible();
  await expect(
    page
      .getByRole("region", { name: "Members", exact: true })
      .getByText("Read-only · Active"),
  ).toBeVisible();
});
