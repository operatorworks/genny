import { createEventStream } from "@operatorworks/switchboard";
import type { StudioEvent } from "@genny/contracts";
import type { FastifyReply } from "fastify";
import { once } from "node:events";
import { Problem } from "./common.js";

export function events() {
  const stream = createEventStream<StudioEvent>({
    maxObservers: 16,
    capacity: 32,
  });
  function connect(reply: FastifyReply) {
    const socket = reply.raw;
    const subscription = stream.subscribe(async (event, signal) => {
      if (!socket.write("data: " + JSON.stringify(event) + "\n\n"))
        await once(socket, "drain", {
          signal: AbortSignal.any([signal, AbortSignal.timeout(5000)]),
        });
    });
    if (subscription.kind === "error")
      throw new Problem(503, "capacity", "Too many listeners");
    reply.hijack();
    socket.once("close", subscription.value.dispose);
    socket.once("error", subscription.value.dispose);
    void subscription.value.ended.then(() => socket.destroy());
    socket.writeHead(200, {
      "Content-Type": "text/event-stream",
      "Cache-Control": "private, no-store",
      "X-Accel-Buffering": "no",
    });
    socket.write("event: ready\ndata: {}\n\n");
  }
  return { connect, publish: stream.publish, close: stream.close };
}
