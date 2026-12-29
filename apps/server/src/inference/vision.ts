import { join } from "node:path";
import { z } from "zod";
import { SavedPrompt, type PromptRole } from "@genny/contracts";
import type { Profiles } from "./profiles.js";
import { invokeChild, type ChildControl } from "./child.js";
import { script } from "./checkpoint.js";

const start = z.strictObject({ event: z.literal("started") });
const result = z.strictObject({ text: SavedPrompt.shape.text });

export async function describeImage(
  config: ReturnType<Profiles["vision"]>,
  image: Buffer,
  target: PromptRole,
  control: ChildControl,
) {
  const { runtime, visionRoot, gpuLock } = config;
  let started = false;
  let answer: z.infer<typeof result> | undefined;
  config.assertCurrent();
  const exit = await invokeChild({
    executable: join(runtime, "comfy-env/bin/python"),
    args: ["-I", "-B", script, visionRoot, gpuLock, target],
    env: {
      PATH: "/usr/bin:/bin",
      HOME: visionRoot,
      HF_HUB_OFFLINE: "1",
      HF_HUB_DISABLE_PROGRESS_BARS: "1",
    },
    timeoutMs: 120000,
    input: image,
    control,
    onLine(line) {
      let frame: unknown;
      try {
        frame = JSON.parse(line);
      } catch {
        return false;
      }
      if (!started) {
        if (!start.safeParse(frame).success) return false;
        started = true;
        control.started();
      } else {
        if (answer) return false;
        const parsed = result.safeParse(frame);
        if (!parsed.success) return false;
        answer = parsed.data;
      }
      return true;
    },
  });
  if (typeof exit !== "number") return exit;
  return exit === 0 && answer ? answer : ("failed" as const);
}
