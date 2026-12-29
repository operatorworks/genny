import { invokeChild } from "./child.js";
import { constants } from "node:fs";
import { mkdtemp, open, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import sharp from "sharp";
import type { Profile } from "./profiles.js";

type Outcome =
  | "deferred"
  | "busy"
  | "resource_exhausted"
  | "failed"
  | "uncertain"
  | "result";

async function invoke(
  cwd: string,
  profile: Profile,
  started: () => void,
  timeoutMs: number,
  admitted: () => boolean,
  running: () => boolean,
  signal: AbortSignal,
): Promise<Outcome> {
  let received = false;
  const status = await invokeChild({
    executable: profile.executable,
    args: ["run"],
    cwd,
    env: profile.env,
    timeoutMs,
    control: { started, admitted, running, signal },
    onLine(line) {
      if (received) return false;
      try {
        const frame = JSON.parse(line);
        if (frame?.event !== "started" || Object.keys(frame).length !== 1)
          return false;
      } catch {
        return false;
      }
      received = true;
      started();
      return true;
    },
  });
  if (typeof status !== "number") return status;
  return status === 77
    ? "resource_exhausted"
    : status === 0
      ? "result"
      : "failed";
}

async function result(path: string, profile: Profile) {
  const file = await open(
    path,
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
  );
  try {
    const stat = await file.stat();
    if (!stat.isFile() || !stat.size || stat.size > 8 << 20)
      return "failed" as const;
    const bytes = await file.readFile();
    const image = sharp(bytes, {
      limitInputPixels: 25_000_000,
      failOn: "warning",
    });
    const { format, width, height, pages } = await image.metadata();
    if (
      format !== "png" ||
      (pages ?? 1) !== 1 ||
      width !== profile.settings.width ||
      height !== profile.settings.height
    )
      return "failed" as const;
    await image.raw().toBuffer();
    return bytes;
  } finally {
    await file.close();
  }
}

export async function runJob(
  root: string,
  profile: Profile,
  prompt: string,
  inputs: Buffer[],
  started: () => void,
  timeoutMs: number,
  admitted: () => boolean = () => true,
  running: () => boolean = () => true,
  signal = new AbortController().signal,
): Promise<Buffer | Exclude<Outcome, "result">> {
  if (
    inputs.length !== profile.count ||
    inputs.some((b) => b.length > profile.maxBytes) ||
    inputs.reduce((sum, b) => sum + b.length, 0) > 32 << 20 ||
    !prompt.trim() ||
    Buffer.byteLength(prompt) > profile.maxPromptBytes
  )
    return "failed";
  const cwd = await mkdtemp(join(root, "job-"));
  let settled = true;
  try {
    const { model, action, settings } = profile;
    const names = inputs.map((_, i) => "input-" + i + ".png");
    for (const [i, input] of inputs.entries())
      await writeFile(join(cwd, names[i]), input, { mode: 0o600 });
    await writeFile(
      join(cwd, "request.json"),
      JSON.stringify({ model, action, settings, prompt, inputs: names }),
      { mode: 0o600 },
    );
    profile.assertCurrent();
    settled = false;
    const status = await invoke(
      cwd,
      profile,
      started,
      timeoutMs,
      admitted,
      running,
      signal,
    );
    settled = status !== "uncertain";
    if (status !== "result") return status;
    return await result(join(cwd, "result.png"), profile);
  } catch {
    return settled ? "failed" : "uncertain";
  } finally {
    if (settled) await rm(cwd, { recursive: true, force: true });
  }
}
