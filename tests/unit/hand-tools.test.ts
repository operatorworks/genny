import { expect, test, vi } from "vitest";
import type { Batch, Command, Preview } from "@genny/contracts";
import {
  gripParts,
  reviewGrip,
  submitGrip,
} from "../../apps/web/src/HandTools.js";

function child(
  id: string,
  left: number,
  mirror = true,
  parent = "parent",
  finished = true,
) {
  return {
    id,
    parentOutputId: parent,
    slots: [{ outputId: finished ? id : undefined }],
    snapshot: {
      region: { left, top: 120, mirror: mirror || undefined, size: 112 },
    },
  } as Batch;
}
test("combined hand images retain the latest finished edit per distinct grip and mirror mode", () => {
  const history = [
    child("pending", 105, true, "parent", false),
    child("other", 42, true, "unrelated"),
    child("new", 100),
    child("original", 100, false),
    child("old", 100),
    child("overlap", 155),
    child("adjacent", 156),
    child("third", 300),
    child("extra", 400),
  ];
  expect(gripParts(history, "parent", true)).toEqual([
    "new",
    "adjacent",
    "third",
  ]);
  expect(gripParts(history, "parent", false)).toEqual(["original"]);
  expect(gripParts(history, undefined, true)).toEqual([]);
});
test.each(["failed", "cancelled"])(
  "lost grip receipt retries exactly but a fresh review after %s gets a new key",
  async (status) => {
    const command = { kind: "refine" } as Command;
    const preview = {
      digest: crypto.randomUUID(),
      revision: "revision",
      effectivePrompts: ["grip"],
    } as Preview;
    const fetcher = vi
      .fn()
      .mockRejectedValueOnce(Error("offline"))
      .mockRejectedValueOnce(Error("offline"))
      .mockImplementation(async () => Response.json({ status }));
    vi.stubGlobal("fetch", fetcher);
    try {
      const first = reviewGrip(command, preview);
      await expect(submitGrip(first)).rejects.toThrow("offline");
      await expect(
        submitGrip(reviewGrip(command, preview)),
      ).resolves.toMatchObject({ status });
      await submitGrip(reviewGrip(command, preview));
      const keys = fetcher.mock.calls.map(([, req]) =>
        req.headers.get("Idempotency-Key"),
      );
      expect(keys.slice(0, 3)).toEqual([first.key, first.key, first.key]);
      expect(keys[3]).not.toBe(first.key);
      expect(fetcher.mock.calls[2][1].body).toBe(fetcher.mock.calls[0][1].body);
    } finally {
      vi.unstubAllGlobals();
    }
  },
);
