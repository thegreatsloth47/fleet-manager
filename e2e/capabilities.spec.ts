import {
  test,
  expect,
  signIn,
  createOrganization,
  organizationPath,
  browserRequest,
  apiPath,
} from "./fixtures";

test("owner can submit unchanged defaults and reader can view but never edit settings", async ({
  page,
  fixtures,
}) => {
  const owner = await fixtures.user("capabilities-owner");
  const reader = await fixtures.user("capabilities-reader");
  await signIn(page, owner);
  const organization = await createOrganization(page, fixtures, owner);
  const path = `${organizationPath(organization)}/capabilities`;
  await page.goto(`${organizationPath(organization)}/dashboard`);
  await page.getByRole("link", { name: "Organization capabilities" }).click();
  await expect(page).toHaveURL(new RegExp(`${path}$`));
  for (const name of ["Mileage", "Maintenance", "Service history"]) {
    await expect(
      page.getByRole("checkbox", { name, exact: true }),
    ).toBeChecked();
  }
  await page.getByRole("button", { name: "Save capabilities" }).click();
  await expect(page.getByRole("status")).toHaveText("Capabilities saved.");

  // A rejected batch and an unchanged save leave no event. Hosted cleanup
  // cannot erase capability history. Effective changes are tested with SQL rollback.
  expect(
    await browserRequest(page, apiPath(path), "POST", {
      expected_version: 0,
      changes: { meters: false },
    }),
  ).toMatchObject({ status: 400 });

  await fixtures.membership(organization, reader, "read_only");
  await signIn(page, reader);
  await page.goto(path);
  await expect(
    page.getByRole("heading", { name: "Organization capabilities" }),
  ).toBeVisible();
  await expect(page.getByText("Enabled", { exact: true })).toHaveCount(3);
  await expect(
    page.getByRole("button", { name: "Save capabilities" }),
  ).toHaveCount(0);
  expect(
    await browserRequest(page, apiPath(path), "POST", {
      expected_version: 0,
      changes: {},
    }),
  ).toMatchObject({ status: 403 });
});
