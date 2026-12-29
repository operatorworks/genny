import { test, expect } from "vitest";
import { spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { request } from "node:http";
import { makeConfig } from "../fixtures/profiles.js";
test("production socket rejects test identity, excludes a second owner and recovers after SIGKILL", async () => {
  const root = mkdtempSync("/tmp/genny-owner-"),
    socketPath = join(root, "api.sock");
  const env = {
    ...process.env,
    GENNY_PROFILES: makeConfig(root),
    GENNY_DATA: root,
    GENNY_SOCKET: socketPath,
    GENNY_OWNER: "real",
    GENNY_ORIGIN: "https://owner.test",
  };
  const start = () =>
    spawn(process.execPath, ["--import", "tsx", "apps/server/src/main.ts"], {
      env,
      stdio: "ignore",
    });
  function get(identity: string) {
    return new Promise<number | undefined>((resolve, reject) => {
      request(
        {
          socketPath,
          path: "/api/v1/batches",
          agent: false,
          headers: { "x-genny-owner": identity },
        },
        (res) => {
          res.resume();
          resolve(res.statusCode);
        },
      )
        .on("error", reject)
        .end();
    });
  }
  async function ready(child: ChildProcess) {
    for (let i = 0; i < 100 && child.exitCode === null; i++) {
      if ((await get("real").catch(() => 0)) === 200) return;
      await wait(100);
    }
    throw new Error("socket unavailable");
  }
  let server = start();
  try {
    await ready(server);
    expect(await get("fixture")).toBe(401);
    const second = start();
    try {
      expect((await once(second, "exit"))[0]).toBe(1);
    } finally {
      second.kill();
    }
    expect(await get("real")).toBe(200);
    server.kill("SIGKILL");
    await once(server, "exit");
    server = start();
    await ready(server);
  } finally {
    server.kill("SIGKILL");
    if (server.exitCode === null && server.signalCode === null)
      await once(server, "exit");
    rmSync(root, { recursive: true, force: true });
  }
}, 30000);
