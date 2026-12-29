import { test, expect, vi } from "vitest";
import { EventEmitter } from "node:events";
import type { FastifyReply } from "fastify";
import { events } from "../../apps/server/src/events.js";
import { merge } from "../../apps/web/src/api.js";
import type { Batch } from "@genny/contracts";
function client() {
  const raw = Object.assign(new EventEmitter(), {
    writeHead: vi.fn(),
    write: vi.fn(() => false),
    destroy: vi.fn(),
  });
  return { raw, reply: { raw, hijack: vi.fn() } as unknown as FastifyReply };
}
test("slow listeners disconnect on overflow, reconnect receives ready then only new changes", async () => {
  const stream = events(),
    a = client();
  stream.connect(a.reply);
  const send = (revision: number) =>
    stream.publish({ batchId: "batch", revision });
  send(1);
  await new Promise((resolve) => setImmediate(resolve));
  for (let i = 2; i <= 33; i++) send(i);
  await vi.waitFor(() => expect(a.raw.destroy).toHaveBeenCalledOnce());
  const b = client();
  stream.connect(b.reply);
  stream.publish({ taskId: "task", revision: 34 });
  await vi.waitFor(() => expect(b.raw.write).toHaveBeenCalledTimes(2));
  expect(b.raw.write.mock.calls.flat().join("")).toMatch(
    /ready[\s\S]*taskId[\s\S]*34/,
  );
  b.raw.emit("close");
  stream.close();
});
test("late history fetch cannot replace newer event state", () => {
  const newer = { id: "id", revision: 5 } as Batch;
  expect(merge([newer], [{ ...newer, revision: 3 }])).toEqual([newer]);
});
