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
