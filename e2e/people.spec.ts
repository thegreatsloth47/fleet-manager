import {
  browserRequest,
  createOrganization,
  expect,
  organizationPath,
  signIn,
  test,
} from "./fixtures";

test.use({
  viewport: { width: 320, height: 800 },
  isMobile: true,
  hasTouch: true,
});

test("owners manage memberships on mobile while admin and member access stays scoped", async ({
  page,
  fixtures,
}) => {
  test.setTimeout(180_000);
  const owner = await fixtures.user("people-owner");
  const admin = await fixtures.user("people-admin");
  const member = await fixtures.user("people-member");

  await page.goto("/invitations/accept#invalid-invitation");
  await expect(page).toHaveURL(/\/invitations\/accept$/);
  await page.getByLabel("Email", { exact: true }).fill(owner.email);
  await page.getByLabel("Password", { exact: true }).fill(owner.password);
  await page.getByRole("button", { name: "Sign in", exact: true }).tap();
  const accept = page.getByRole("button", {
    name: "Accept invitation",
    exact: true,
  });
  await expect(accept).toBeVisible();
  await expect(page).toHaveURL(/\/invitations\/accept$/);
  await accept.tap();
  await expect(page.getByRole("main").getByRole("alert")).toContainText(
    "This invitation is unavailable.",
  );

  const org = await createOrganization(page, fixtures, owner);
  await fixtures.membership(org, admin, "admin");
  await fixtures.membership(org, member, "driver");
  const path = `${organizationPath(org)}/members`;
  const api = `/api/organizations/${org}/people`;
  await signIn(page, member);
  await expect(
    page.getByRole("link", { name: "Members and invitations" }),
  ).toHaveCount(0);
  expect(
    (await browserRequest(page, api, "POST", { action: "revoke" })).status,
  ).toBe(404);
  await page.goto(path);
  await expect(
    page.getByRole("heading", { name: "Members and invitations" }),
  ).toHaveCount(0);

  await signIn(page, owner);
  await page.getByRole("link", { name: "Members and invitations" }).tap();
  await expect(
    page.getByRole("heading", { name: "Members and invitations" }),
  ).toBeVisible();
  await expect(
    page.getByText("The last active owner must remain."),
  ).toBeVisible();
  await expect(page.getByText("No invitations yet.")).toBeVisible();
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          document.documentElement.scrollWidth -
          document.documentElement.clientWidth,
      ),
    )
    .toBeLessThanOrEqual(1);
  const editor = page.getByRole("form", { name: `Manage ${member.email}` });
  const role = editor.getByRole("combobox", { name: "Role", exact: true });
  const revoke = editor.getByRole("button", { name: "Revoke access" });
  expect((await revoke.boundingBox())?.height).toBeGreaterThanOrEqual(44);

  // A separate request changes the membership while the existing form holds version zero.
  expect(
    (
      await browserRequest(page, api, "POST", {
        action: "set_role",
        userId: member.id,
        version: 0,
        role: "read_only",
      })
    ).status,
  ).toBe(200);
  await revoke.tap();
  await expect(page.getByRole("main").getByRole("alert")).toHaveText(
    "Membership changed. Refresh before saving.",
  );
  await expect(revoke).toBeDisabled();
  const refresh = page.getByRole("button", { name: "Refresh directory" });
  await refresh.focus();
  await expect(refresh).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(role).toHaveValue("read_only");

  const memberItem = page
    .getByRole("listitem")
    .filter({ has: page.getByRole("heading", { name: member.email }) });
  await revoke.tap();
  await expect(memberItem.getByText("Read-only · Revoked")).toBeVisible();
  await editor.getByRole("button", { name: "Reactivate membership" }).tap();
  await expect(memberItem.getByText("Read-only · Active")).toBeVisible();

  await signIn(page, member);
  await expect(
    page.getByRole("link", { name: "Members and invitations" }),
  ).toHaveCount(0);
  expect(
    (await browserRequest(page, api, "POST", { action: "revoke" })).status,
  ).toBe(404);

  await signIn(page, admin);
  await page.getByRole("link", { name: "Members and invitations" }).tap();
  await expect(page.getByRole("heading", { name: member.email })).toBeVisible();
  await expect(page.getByRole("button", { name: "Revoke access" })).toHaveCount(
    0,
  );
  await expect(
    page.getByRole("combobox", { name: "Invitation role" }).locator("option"),
  ).toHaveText(["Driver", "Read-only"]);
  expect(
    (
      await browserRequest(page, api, "POST", {
        action: "revoke",
        userId: member.id,
        version: 3,
      })
    ).status,
  ).toBe(403);
  expect(
    (
      await browserRequest(page, api, "POST", {
        action: "issue",
        email: member.email,
        role: "owner",
      })
    ).status,
  ).toBe(403);
});
