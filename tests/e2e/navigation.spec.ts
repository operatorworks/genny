import { test, expect } from "@playwright/test";
import { origin } from "../fixtureOrigin.js";
test("follow an external link, reload and directly open Library", async ({
  page,
}) => {
  await page.setExtraHTTPHeaders({ "x-genny-owner": "fixture" });
  const url = origin + "/#/library";
  await page.route("http://localhost:41555/", (r) =>
    r.fulfill({
      contentType: "text/html",
      body: '<a href="' + url + '">Studio</a>',
    }),
  );
  await page.goto("http://localhost:41555/");
  const session = await page.context().newCDPSession(page);
  await session.send("Network.enable");
  const sent = new Promise<Record<string, unknown>>((resolve) =>
    session.once("Network.requestWillBeSentExtraInfo", (event) =>
      resolve(
        Object.fromEntries(
          Object.entries(event.headers).map(([k, v]) => [k.toLowerCase(), v]),
        ),
      ),
    ),
  );
  for (const visit of [
    () => page.click("a"),
    () => page.reload(),
    async () => {
      await page.goto("about:blank");
      await page.goto(url);
    },
  ]) {
    const [doc, assets] = await Promise.all([
      page.waitForResponse((r) => r.url() === origin + "/"),
      page.waitForResponse((r) =>
        r.url().startsWith(origin + "/api/v1/assets"),
      ),
      visit(),
    ]);
    expect(doc.status()).toBe(200);
    expect(assets.status()).toBe(200);
    await expect(page).toHaveURL(url);
    await expect(page.locator("[aria-current=page]")).toHaveText("Library");
  }
  expect(await sent).toMatchObject({
    "sec-fetch-site": "cross-site",
    "sec-fetch-mode": "navigate",
    "sec-fetch-dest": "document",
  });
});

test("refusing Back keeps unsaved references and the Forward entry", async ({
  page,
}) => {
  await page.setExtraHTTPHeaders({ "x-genny-owner": "fixture" });
  await page.goto("/#/library");
  await page.getByRole("link", { name: "References", exact: true }).click();
  await page.getByRole("link", { name: "Poses", exact: true }).click();
  await page.getByRole("link", { name: "References", exact: true }).click();
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        window.addEventListener("popstate", () => resolve(), { once: true });
        history.go(-2);
      }),
  );
  const field = page.getByPlaceholder("Name", { exact: true });
  await field.fill("Keep me");
  page.once("dialog", (d) => d.dismiss());
  await page.goBack();
  await expect(page).toHaveURL(/tab=references$/);
  await expect(field).toHaveValue("Keep me");
  page.once("dialog", (d) => d.dismiss());
  await page.getByRole("link", { name: "Create", exact: true }).click();
  await expect(field).toHaveValue("Keep me");
  await field.clear();
  await page.goForward();
  await expect(page.getByRole("button", { name: "+ New pose" })).toBeVisible();
});

test("Library falls back to uploads and handles same-tab links and history", async ({
  page,
}) => {
  await page.setExtraHTTPHeaders({ "x-genny-owner": "fixture" });
  await page.goto("/#/library?tab=nothing");
  await expect(page.getByLabel("Search images")).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.getByRole("link", { name: "Poses", exact: true }).click();
  await page.reload();
  await expect(page.getByRole("button", { name: "+ New pose" })).toBeVisible();
  await page.goBack();
  await expect(page.getByLabel("Search images")).toBeVisible();
  await page.goForward();
  await expect(page.getByRole("button", { name: "+ New pose" })).toBeVisible();
});
