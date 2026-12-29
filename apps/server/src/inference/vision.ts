import { execFile } from "node:child_process";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { SavedPrompt } from "@genny/contracts";
import { Problem } from "../common.js";
import type { Profiles } from "./profiles.js";

export function visionBusy() {
  return new Problem(
    503,
    "busy",
    "Spark is busy. Try again after the current image finishes.",
  );
}

export function describeImage(
  config: ReturnType<Profiles["vision"]>,
  image: Buffer,
  running?: () => boolean,
) {
  const { runtime, visionRoot, gpuLock } = config;
  return new Promise<string>((resolve, reject) => {
    const child = execFile(
      join(runtime, "comfy-env/bin/python"),
      [
        "-I",
        "-B",
        fileURLToPath(
          new URL("../../../../deploy/describe.py", import.meta.url),
        ),
        visionRoot,
        gpuLock,
      ],
      {
        env: {
          PATH: "/usr/bin:/bin",
          HOME: visionRoot,
          HF_HUB_OFFLINE: "1",
          HF_HUB_DISABLE_PROGRESS_BARS: "1",
        },
        timeout: 120000,
        killSignal: "SIGKILL",
        maxBuffer: 65536,
        encoding: "utf8",
      },
      (err, stdout) => {
        clearInterval(timer);
        if (err?.code === 75) return reject(visionBusy());
        const text = SavedPrompt.shape.text.safeParse(stdout);
        if (err || !text.success)
          return reject(
            new Problem(
              503,
              "vision",
              "Could not describe this image. Check the local vision model and try again.",
            ),
          );
        resolve(text.data);
      },
    );
    const timer = setInterval(() => {
      if (running && !running()) child.kill("SIGKILL");
    }, 250);
    child.stdin!.on("error", () => child.kill("SIGKILL"));
    child.stdin!.end(image);
  });
}
