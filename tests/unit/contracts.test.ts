import { test, expect } from "vitest";
import { Command } from "@genny/contracts";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
test("rejects malformed commands and unknown fields", () => {
  for (const input of [
    { kind: "unknown" },
    { kind: "reroll", batchId: crypto.randomUUID(), path: "foo" },
    { kind: "refine", instruction: " " },
  ])
    expect(Command.safeParse(input).success).toBe(false);
});
test("Switchboard archive matches recorded hashes and lockfile", () => {
  const read = (p: string) => JSON.parse(readFileSync(p, "utf8"));
  const { sha, sha256, integrity } = read(
    "vendor/switchboard/switchboard.json",
  );
  const data = readFileSync("vendor/switchboard/switchboard-" + sha + ".tgz");
  expect(createHash("sha256").update(data).digest("hex")).toBe(sha256);
  expect("sha512-" + createHash("sha512").update(data).digest("base64")).toBe(
    integrity,
  );
  expect(
    read("package-lock.json").packages[
      "node_modules/@operatorworks/switchboard"
    ].integrity,
  ).toBe(integrity);
});
