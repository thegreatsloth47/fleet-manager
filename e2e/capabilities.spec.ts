import {
  test,
  expect,
  signIn,
  createOrganization,
  organizationPath,
  browserRequest,
  apiPath,
} from "./fixtures";

test("owner can change capabilities and reader can view but never edit settings", async ({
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

  expect(
    await browserRequest(page, apiPath(path), "POST", {
      expected_version: 0,
      changes: { meters: false },
    }),
  ).toMatchObject({ status: 400 });

  const service = page.getByRole("checkbox", {
    name: "Service history",
    exact: true,
  });
  await service.uncheck();
  const saved = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === apiPath(path) &&
      response.request().method() === "POST",
  );
  await page.getByRole("button", { name: "Save capabilities" }).click();
  expect((await saved).status()).toBe(200);
  await page.reload();
  await expect(service).not.toBeChecked();
  // The UI refresh can race Playwright's access to the original response body.
  // A fresh no-op checks the committed version without generating another event.
  expect(
    await browserRequest(page, apiPath(path), "POST", {
      expected_version: 1,
      changes: {},
    }),
  ).toEqual({ status: 200, body: { version: 1 } });

  await fixtures.membership(organization, reader, "read_only");
  await signIn(page, reader);
  await page.goto(path);
  await expect(
    page.getByRole("heading", { name: "Organization capabilities" }),
  ).toBeVisible();
  await expect(page.getByText("Enabled", { exact: true })).toHaveCount(2);
  await expect(page.getByText("Disabled", { exact: true })).toHaveCount(1);
  await expect(
    page.getByRole("button", { name: "Save capabilities" }),
  ).toHaveCount(0);
  expect(
    await browserRequest(page, apiPath(path), "POST", {
      expected_version: 1,
      changes: {},
    }),
  ).toMatchObject({ status: 403 });
});
