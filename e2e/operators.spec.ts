import {
  browserRequest,
  createOrganization,
  expect,
  organizationPath,
  signIn,
  test,
} from "./fixtures";

test("managers maintain operators and their history while tenant and role boundaries hold", async ({
  fixtures,
  page,
}) => {
  test.setTimeout(240_000);
  const owner = await fixtures.user("operator-owner");
  const admin = await fixtures.user("operator-admin");
  const driver = await fixtures.user("operator-driver");
  const reader = await fixtures.user("operator-reader");
  const outsider = await fixtures.user("operator-outsider");
  await signIn(page, outsider);
  await createOrganization(
    page,
    fixtures,
    outsider,
    "outside-operator-organization",
  );
  await signIn(page, owner);
  const org = await createOrganization(
    page,
    fixtures,
    owner,
    "operator-organization",
  );
  await fixtures.membership(org, admin, "admin");
  await fixtures.membership(org, driver, "driver");
  await fixtures.membership(org, reader, "read_only");
  const path = `${organizationPath(org)}/operators`;
  const api = `/api/organizations/${org}/operators`;
  const first = fixtures.operatorIntent(org, "operator-first");
  const second = fixtures.operatorIntent(org, "operator-second");
  const corrected = "Corrected operator name";

  for (const user of [driver, reader, outsider]) {
    await signIn(page, user);
    await page.goto(path);
    await expect(
      page.getByRole("heading", { name: "Operators", exact: true }),
    ).toHaveCount(0);
    expect(
      (
        await browserRequest(page, api, "POST", {
          action: "create",
          name: "Unauthorized operator",
        })
      ).status,
    ).toBe(404);
  }

  await page.setViewportSize({ width: 390, height: 800 });
  await signIn(page, admin);
  await page.getByRole("link", { name: "Operators", exact: true }).click();
  await expect(page.getByText("No active operators.")).toBeVisible();
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          document.documentElement.scrollWidth -
          document.documentElement.clientWidth,
      ),
    )
    .toBeLessThanOrEqual(1);
  const create = page.getByRole("form", { name: "Create operator" });
  for (const name of [first, second]) {
    await create.getByRole("textbox", { name: "Operator name" }).fill(name);
    await create.getByRole("button", { name: "Create operator" }).click();
    await expect(
      page.getByRole("heading", { name, exact: true }),
    ).toBeVisible();
  }
  const operatorId = await fixtures.registerOperator(org, first);
  const secondId = await fixtures.registerOperator(org, second);
  const cardFor = (name: string) =>
    page.getByRole("listitem").filter({
      has: page.getByRole("heading", { name, exact: true }),
    });
  await expect(
    cardFor(first)
      .getByRole("paragraph")
      .filter({ hasText: /^No linked member$/ }),
  ).toBeVisible();
  await cardFor(first).locator("summary").click();
  const rename = cardFor(first).getByRole("form", { name: "Correct name" });
  await rename.getByRole("textbox", { name: "Operator name" }).fill(corrected);
  await rename.getByRole("button", { name: "Save name" }).click();
  await expect(rename.getByRole("alert")).toContainText("Enter a reason");
  await rename
    .getByRole("textbox", { name: "Reason for correction" })
    .fill("Corrected spelling");
  await rename.getByRole("button", { name: "Save name" }).click();
  const card = cardFor(corrected);
  await expect(card).toBeVisible();

  const link = card.getByRole("form", { name: "Link a member" });
  for (const member of [driver.id, "", driver.id]) {
    await link
      .getByRole("combobox", { name: "Member account" })
      .selectOption(member);
    await link
      .getByRole("textbox", { name: "Reason for link change" })
      .fill(member ? "Link verified account" : "Remove obsolete link");
    await link.getByRole("button", { name: "Save member link" }).click();
    await expect(
      card.getByRole("paragraph").filter({
        hasText: member
          ? `Linked member: ${driver.email}`
          : /^No linked member$/,
      }),
    ).toBeVisible();
  }
  for (const [memberId, status] of [
    [driver.id, 409],
    [outsider.id, 404],
  ] as const) {
    expect(
      (
        await browserRequest(page, api, "POST", {
          action: "link",
          operatorId: secondId,
          memberId,
          reason: "Competing link",
        })
      ).status,
    ).toBe(status);
  }

  await signIn(page, owner);
  await page.goto(path);
  const peopleApi = `/api/organizations/${org}/people`;
  expect(
    (
      await browserRequest(page, peopleApi, "POST", {
        action: "revoke",
        userId: driver.id,
        version: 0,
      })
    ).status,
  ).toBe(200);
  expect(
    (
      await browserRequest(page, api, "POST", {
        action: "link",
        operatorId,
        memberId: driver.id,
        reason: "Revoked account",
      })
    ).status,
  ).toBe(404);
  expect(
    (
      await browserRequest(page, peopleApi, "POST", {
        action: "reactivate",
        userId: driver.id,
        role: "driver",
        version: 1,
      })
    ).status,
  ).toBe(200);
  await page.reload();
  await expect(
    card.getByRole("paragraph").filter({ hasText: /^No linked member$/ }),
  ).toBeVisible();
  await card.locator("summary").click();
  const retirement = card.getByRole("form", { name: "Retire operator" });
  await expect(
    retirement.getByText(/Close any active vehicle assignments first/),
  ).toBeVisible();
  await retirement
    .getByRole("textbox", { name: "Reason for retirement" })
    .fill("Operator left the fleet");
  await retirement
    .getByRole("button", { name: "Retire operator", exact: true })
    .click();
  const retired = page.getByRole("region", { name: "Retired operators" });
  await expect(retired.getByRole("heading", { name: corrected })).toBeVisible();
  await expect(retired.getByText("Manage operator")).toHaveCount(0);
  for (const fields of [
    { action: "rename", name: "Cannot edit retired operator" },
    { action: "link", memberId: driver.id },
  ]) {
    expect(
      (
        await browserRequest(page, api, "POST", {
          ...fields,
          operatorId,
          reason: "Retired account update",
        })
      ).status,
    ).toBe(404);
  }

  await retired
    .getByRole("link", { name: `Identity history for ${corrected}` })
    .click();
  const event = (title: string) =>
    page.getByRole("listitem").filter({
      has: page.getByRole("heading", { name: title, exact: true }),
    });
  await expect(event("Name corrected")).toContainText("Corrected spelling");
  await expect(event("Name corrected")).toContainText(first);
  await expect(event("Name corrected")).toContainText(corrected);
  await expect(event("Name corrected")).toContainText(admin.email);
  await expect(event("Name corrected").locator("time")).toHaveAttribute(
    "datetime",
    /\d{4}-\d{2}-\d{2}T/,
  );
  await expect(event("Member unlinked after revocation")).toContainText(
    driver.email,
  );
  await expect(event("Member unlinked after revocation")).toContainText(
    owner.email,
  );
  await expect(event("Operator retired")).toContainText(
    "Operator left the fleet",
  );
});
