import { spawn } from "node:child_process";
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

function invoke(
  cwd: string,
  profile: Profile,
  started: () => void,
  timeoutMs: number,
  running?: () => boolean,
) {
  return new Promise<Outcome>((resolve) => {
    const child = spawn(profile.executable, ["run"], {
      cwd,
      env: profile.env,
      detached: true,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let received = false,
      stdout = "",
      size = 0;
    let aborted = false;
    function abort() {
      if (aborted) return;
      aborted = true;
      clearInterval(monitor);
      clearTimeout(timer);
      if (child.pid) {
        try {
          process.kill(-child.pid, "SIGKILL");
        } catch {
          /* systemd must reap any detached descendants */
        }
      }
      child.stdout.destroy();
      child.stderr.destroy();
      resolve("uncertain");
    }
    const timer = setTimeout(abort, timeoutMs);
    const monitor = running
      ? setInterval(() => {
          if (!running()) abort();
        }, 250)
      : undefined;
    child.once("error", abort);
    child.stdout.on("error", abort);
    child.stderr.on("error", abort);
    child.stderr.on("data", (data: Buffer) => {
      size += data.length;
      if (size > 65536) abort();
    });
    child.stdout.on("data", (data: Buffer) => {
      size += data.length;
      if (size > 65536) return abort();
      stdout += data.toString();
      if (received || !stdout.includes("\n")) return;
      try {
        const line = JSON.parse(stdout.split("\n", 1)[0]);
        if (line?.event !== "started" || Object.keys(line).length !== 1) return;
        received = true;
        started();
      } catch {
        if (received) abort();
      }
    });
    child.once("close", (code, signal) => {
      clearTimeout(timer);
      clearInterval(monitor);
      if (aborted) return;
      if (signal || code === null) return abort();
      // An extant process group after the launcher exits is an ambiguous outcome.
      if (child.pid) {
        try {
          process.kill(-child.pid, 0);
          return abort();
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== "ESRCH") return abort();
        }
      }
      if (code === 75 && stdout === "") return resolve("busy");
      if (!received || !/^.+\n$/.test(stdout)) return resolve("failed");
      resolve(
        code === 77 ? "resource_exhausted" : code === 0 ? "result" : "failed",
      );
    });
  });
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
  running?: () => boolean,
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
    if (!admitted()) return "deferred";
    settled = false;
    const status = await invoke(cwd, profile, started, timeoutMs, running);
    settled = status !== "uncertain";
    if (status !== "result") return status;
    return await result(join(cwd, "result.png"), profile);
  } catch {
    return settled ? "failed" : "uncertain";
  } finally {
    if (settled) await rm(cwd, { recursive: true, force: true });
  }
}
