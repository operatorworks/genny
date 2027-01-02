import { handPlans, handImage } from "./handTools.js";
import { extractPose } from "./inference/pose.js";
import Fastify, { type FastifyRequest } from "fastify";
import multipart from "@fastify/multipart";
import files from "@fastify/static";
import { z } from "zod";
import {
  CreateCharacterProfile,
  CreatePose,
  PoseChange,
  PromptRole,
  ReviewEdit,
  JobKind,
  JobView,
  Role,
  ImageTags,
  ImageUse,
  SavedPrompt,
  Command,
  Submit,
  id,
  name,
} from "@genny/contracts";
import { Problem } from "./common.js";
import { Queue } from "./queue.js";
import { saveAsset } from "./assets.js";
import { events } from "./events.js";
import { fileURLToPath } from "node:url";

export const webRoot = fileURLToPath(
  new URL("../../web/dist/", import.meta.url),
);
export function requireOwner(
  req: FastifyRequest,
  owner: string,
  origin: string,
  serveWeb = false,
) {
  if (!owner || req.headers["x-genny-owner"] !== owner)
    throw new Problem(401, "unauthorized", "Sign in through the private proxy");
  if (
    (((req.method !== "GET" && req.method !== "HEAD") ||
      req.headers.origin !== undefined) &&
      req.headers.origin !== origin) ||
    (req.headers["sec-fetch-site"] === "cross-site" &&
      !(
        serveWeb &&
        req.method === "GET" &&
        req.raw.url === "/" &&
        req.headers.origin === undefined &&
        req.headers["sec-fetch-mode"] === "navigate" &&
        req.headers["sec-fetch-dest"] === "document"
      ))
  )
    throw new Problem(403, "origin", "Use the studio origin");
}
const key = (req: FastifyRequest) =>
  z
    .string()
    .regex(/^[\w.-]{1,128}$/)
    .parse(req.headers["idempotency-key"]);
const params = z.strictObject({ id });
const promptEdit = z.strictObject({
  name,
  text: SavedPrompt.shape.text,
  expectedName: z.string().min(1).max(120),
  expectedText: z.string().min(1).max(2048),
});
const assetChange = z
  .strictObject({
    name: name.optional(),
    archived: z.boolean().optional(),
    tags: ImageTags.optional(),
  })
  .refine((c) => Object.keys(c).length > 0);
const change = z
  .strictObject({ name: name.optional(), archived: z.boolean().optional() })
  .refine((c) => Object.keys(c).length > 0);
export function routes(
  queue: Queue,
  stream: ReturnType<typeof events>,
  owner: string,
  origin: string,
  serveWeb = true,
) {
  const app = Fastify({ bodyLimit: 128 * 1024 });
  const { store } = queue;
  app.addHook("onRequest", async (req, reply) => {
    reply.header("cache-control", "private, no-store");
    reply.header("x-content-type-options", "nosniff");
    reply.header(
      "content-security-policy",
      "default-src 'self'; img-src 'self' blob:; frame-ancestors 'none'; base-uri 'none'",
    );
    requireOwner(req, owner, origin, serveWeb);
  });
  app.setErrorHandler((error, _, reply) => {
    const status =
      error instanceof Problem
        ? error.status
        : error instanceof z.ZodError
          ? 422
          : error instanceof Error &&
              "statusCode" in error &&
              error.statusCode === 413
            ? 413
            : error instanceof Error &&
                "statusCode" in error &&
                Number(error.statusCode) < 500
              ? 422
              : 503;
    reply.code(status).send(
      error instanceof Problem
        ? { code: error.code, message: error.message }
        : {
            code:
              status === 413
                ? "oversize"
                : status === 422
                  ? "invalid"
                  : "unavailable",
            message:
              status === 413
                ? "Upload exceeds 20 MiB"
                : status === 422
                  ? "Check fields, names and input limits"
                  : "Studio unavailable",
          },
    );
  });
  app.setNotFoundHandler((_, reply) =>
    reply.code(404).send({ code: "missing", message: "Not found" }),
  );
  if (serveWeb) app.register(files, { root: webRoot, cacheControl: false });
  app.register(multipart, {
    limits: { fileSize: 20 * 1024 * 1024, files: 1, fields: 3, parts: 4 },
  });
  const api = "/api/v1/";
  app.get(api + "vision", async () => {
    try {
      queue.profiles.vision();
      return { available: true };
    } catch {
      return { available: false };
    }
  });
  app.get(api + "profiles", () => queue.profiles.list());
  for (const table of [
    "assets",
    "prompts",
    "batches",
    "character-profiles",
  ] as const) {
    app.get(api + table, async (req) =>
      store.page(
        table,
        z
          .strictObject({
            cursor: z.coerce.number().int().positive().optional(),
          })
          .parse(req.query).cursor,
      ),
    );
    if (table !== "batches")
      app.patch(api + table + "/:id", async (req) => {
        const { id } = params.parse(req.params);
        if (table === "prompts" && !change.safeParse(req.body).success)
          return store.editPrompt(id, promptEdit.parse(req.body));
        if (table === "assets")
          return store.patchAsset(id, assetChange.parse(req.body));
        return store.patch(table, id, change.parse(req.body));
      });
  }
  app.post(api + "assets", async (req) => {
    const fields: Record<string, unknown> = Object.create(null);
    let bytes: Buffer | undefined;
    for await (const part of req.parts()) {
      if (part.type === "file") {
        if (part.fieldname !== "file" || bytes)
          throw new Problem(422, "file", "Choose one file");
        bytes = await part.toBuffer();
      } else {
        if (
          Object.hasOwn(fields, part.fieldname) ||
          part.valueTruncated ||
          part.fieldnameTruncated
        )
          throw new Problem(422, "field", "Invalid upload fields");
        fields[part.fieldname] = part.value;
      }
    }
    const input = z
      .strictObject({ role: Role, name, tags: z.string().optional() })
      .parse(fields);
    let tags: string[] | undefined;
    if (input.tags !== undefined) {
      if (input.role !== "image")
        throw new Problem(422, "role", "Only uploaded images have tags.");
      let raw: unknown;
      try {
        raw = JSON.parse(input.tags);
      } catch {
        throw new Problem(422, "tags", "Invalid tags");
      }
      tags = ImageTags.parse(raw);
    }
    if (!bytes) throw new Problem(422, "file", "Choose a photo");
    return saveAsset(store, bytes, input.name, input.role, tags);
  });
  app.post(api + "assets/:id/use", async (req) =>
    store.useImage(params.parse(req.params).id, ImageUse.parse(req.body)),
  );
  app.get(api + "assets/:id/image", async (req, reply) =>
    reply.type("image/png").send(store.image(params.parse(req.params).id)),
  );
  app.post(api + "assets/:id/describe", async (req, reply) => {
    const { role } = z
      .strictObject({ role: PromptRole.default("general") })
      .parse(req.body === undefined ? {} : req.body);
    const task = await queue.describe(
      key(req),
      params.parse(req.params).id,
      role,
    );
    return reply.code(202).send(task);
  });
  app.get(api + "jobs", async (req) => {
    const { view, cursor } = z
      .strictObject({
        view: JobView,
        cursor: z.coerce.number().int().positive().optional(),
      })
      .parse(req.query);
    return queue.jobs(view, cursor);
  });
  const jobParams = params.extend({ kind: JobKind });
  app.get(api + "jobs/:kind/:id", async (req) => {
    const { kind, id } = jobParams.parse(req.params);
    return queue.job(kind, id);
  });
  const describe = api + "jobs/describe/:id";
  app.patch(describe + "/review", async (req) =>
    queue.review(params.parse(req.params).id, ReviewEdit.parse(req.body)),
  );
  app.post(describe + "/review/save", async (req) =>
    queue.saveReview(
      key(req),
      params.parse(req.params).id,
      ReviewEdit.parse(req.body),
    ),
  );
  app.post(describe + "/retry", async (req, reply) => {
    z.strictObject({}).optional().parse(req.body);
    const task = await queue.retryDescription(
      key(req),
      params.parse(req.params).id,
    );
    return reply.code(202).send(task);
  });
  app.post(api + "jobs/:kind/:id/cancel", async (req, reply) => {
    z.strictObject({}).optional().parse(req.body);
    const { kind, id } = jobParams.parse(req.params);
    const requestKey = key(req);
    const job = await queue.cancel(requestKey, kind, id);
    return reply.code(queue.stopping(requestKey) ? 202 : 200).send(job);
  });
  app.post(api + "batches/:id/cancel", async (req, reply) => {
    z.strictObject({}).optional().parse(req.body);
    const requestKey = key(req);
    const batch = await queue.cancelBatch(
      requestKey,
      params.parse(req.params).id,
    );
    return reply.code(queue.stopping(requestKey) ? 202 : 200).send(batch);
  });
  app.post(api + "prompts", async (req) => {
    const p = SavedPrompt.omit({ id: true, archived: true }).parse(req.body);
    return store.prompt(p.name, p.text, p.role, p.sourceAssetId);
  });
  app.post(api + "character-profiles", async (req) =>
    store.createProfile(CreateCharacterProfile.parse(req.body)),
  );
  app.get(api + "poses", () => store.poses());
  app.post(api + "poses", (req) =>
    store.createPose(CreatePose.parse(req.body)),
  );
  app.patch(api + "poses/:id", (req) =>
    store.updatePose(params.parse(req.params).id, PoseChange.parse(req.body)),
  );
  app.post(api + "pose/extract", (req) => extractPose(store, req.body));
  app.post(api + "batches/:id/hands", (req) =>
    handPlans(
      store,
      params.parse(req.params).id,
      z.strictObject({ mirror: z.boolean() }).parse(req.body).mirror,
    ),
  );
  app.get(api + "batches/:id/composite", async (req, reply) =>
    reply
      .type("image/png")
      .send(await handImage(store, params.parse(req.params).id, req.query)),
  );
  app.post(api + "preview", (req) => queue.preview(Command.parse(req.body)));
  app.get(api + "batches/:id", async (req) =>
    store.batch(params.parse(req.params).id),
  );
  app.get(api + "batches/:id/inputs/:index/image", async (req, reply) => {
    const { id, index } = params
      .extend({ index: z.string().regex(/^[0-9]$/) })
      .parse(req.params);
    const input = store.batch(id).snapshot.inputs[Number(index)];
    if (!input) throw new Problem(404, "missing", "Input not found.");
    return reply.type("image/png").send(store.read(input.preparedHash));
  });
  app.post(api + "batches", async (req, reply) => {
    const batch = await queue.submit(key(req), Submit.parse(req.body));
    return reply.code(202).send(batch);
  });
  app.post(api + "batches/:id/slots/:index/retry", async (req, reply) => {
    const { id, index } = params
      .extend({ index: z.string().regex(/^[0-3]$/) })
      .parse(req.params);
    z.strictObject({}).optional().parse(req.body);
    return reply.code(202).send(await queue.retry(key(req), id, Number(index)));
  });
  app.get(api + "events", (_, reply) => stream.connect(reply));
  return app;
}
