import { test, expect } from "vitest";
import { routes } from "../../apps/server/src/routes.js";
import { events } from "../../apps/server/src/events.js";
import type { Queue } from "../../apps/server/src/queue.js";
// @ts-expect-error Standalone Node proxy has no TypeScript build.
import { proxyHeaders } from "../../deploy/proxy-headers.mjs";
test("only authenticated top-level studio documents may enter from another site", async () => {
  const origin = "https://studio.test",
    owner = "owner";
  const metadata = {
    "sec-fetch-site": "cross-site",
    "sec-fetch-mode": "navigate",
    "sec-fetch-dest": "document",
  };
  const forwarded = proxyHeaders(
    { ...metadata, "x-genny-owner": "forged", origin },
    owner,
  );
  expect(forwarded).toEqual({ ...metadata, "x-genny-owner": owner, origin });
  const headers: Record<string, string> = proxyHeaders(metadata, owner);
  for (const web of [true, false]) {
    const app = routes({} as Queue, events(), owner, origin, web);
    try {
      const visit = await app.inject({ url: "/", headers });
      expect(visit.statusCode).toBe(web ? 200 : 403);
      if (web) {
        expect(visit.headers["content-type"]).toMatch(/html/);
        expect(visit.headers["cache-control"]).toContain("no-store");
        expect(visit.headers["content-security-policy"]).toContain(
          "frame-ancestors 'none'",
        );
        expect(
          (await app.inject({ url: "/", headers: { "x-genny-owner": owner } }))
            .statusCode,
        ).toBe(200);
      }
      expect(
        (await app.inject({ url: "/", headers: metadata })).statusCode,
      ).toBe(401);
      for (const url of [
        "/?query",
        "/api/v1/events",
        "/api/v1/assets/a/image",
        "/api/v1/assets",
      ])
        expect((await app.inject({ url, headers })).statusCode).toBe(403);
      for (const change of [
        { origin },
        { origin: "null" },
        { origin: "https://other.test" },
        { "sec-fetch-mode": "cors" },
        { "sec-fetch-mode": undefined },
        { "sec-fetch-dest": undefined },
        { "sec-fetch-dest": "iframe" },
      ])
        expect(
          (
            await app.inject({
              url: "/",
              headers: JSON.parse(JSON.stringify({ ...headers, ...change })),
            })
          ).statusCode,
        ).toBe(403);
      for (const method of ["POST", "HEAD"] as const)
        expect(
          (
            await app.inject({
              method,
              url: "/",
              headers: { ...headers, origin },
            })
          ).statusCode,
        ).toBe(403);
    } finally {
      await app.close();
    }
  }
});
