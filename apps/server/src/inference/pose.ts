import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { Candidates, Extraction, PoseRequest } from "@genny/contracts";
import { Problem } from "../common.js";
import type { Store } from "../store.js";
let busy = false;
const unavailable = () =>
  new Problem(
    503,
    "detector",
    "Pose detector unavailable. Retry or start blank.",
  );
export async function extractPose(store: Store, body: unknown) {
  const { assetId, expectedCount } = PoseRequest.parse(body);
  const { asset, hash } = store.input(assetId);
  if (asset.role !== "pose" || asset.archived)
    throw new Problem(422, "pose", "Choose an active pose photo.");
  const python = process.env.GENNY_POSE_PYTHON,
    model = process.env.GENNY_POSE_MODEL;
  if (!python || !model) throw unavailable();
  if (busy)
    throw new Problem(
      503,
      "pose_busy",
      "Another photo is being analyzed. Retry shortly.",
    );
  busy = true;
  try {
    const bytes = store.image(assetId);
    const raw = await new Promise<string>((resolve, reject) => {
      const child = execFile(
        python,
        [
          "-IB",
          fileURLToPath(new URL("../../../../deploy/pose.py", import.meta.url)),
          model,
        ],
        {
          env: {
            PATH: "/usr/bin:/bin",
            OPENBLAS_NUM_THREADS: "1",
            OMP_NUM_THREADS: "1",
          },
          timeout: 30000,
          killSignal: "SIGKILL",
          maxBuffer: 128 * 1024,
        },
        (err, out) => (err ? reject(unavailable()) : resolve(out)),
      );
      child.stdin?.on("error", () => {}).end(bytes);
    });
    const people = Candidates.parse(JSON.parse(raw));
    const warnings: string[] = [];
    if (!people.length)
      warnings.push(
        "No person detected. Add a mannequin and place its head on the photo, or retry.",
      );
    if (people.length > 3)
      warnings.push(
        "Four or more people detected. Remove extra candidates before assigning portraits.",
      );
    if (expectedCount && people.length !== expectedCount)
      warnings.push(
        "Detected " +
          people.length +
          " people. Adjust figures or change the target.",
      );
    if (people.some((joints) => joints.some((p) => !p || p.confidence < 0.75)))
      warnings.push("Check missing or low-confidence joints.");
    if (people.some((joints) => joints.some((p) => p && !p.world)))
      warnings.push("Some depth estimates use the mannequin template.");
    return Extraction.parse({
      width: asset.width,
      height: asset.height,
      origin: {
        kind: "photo",
        assetId,
        hash,
        detectorRevision: "mediapipe-0.10.18-full-f16-v1-5134a3aa-3d-v2",
      },
      candidates: people.map((joints) => ({ id: randomUUID(), joints })),
      warnings,
    });
  } catch (e) {
    throw e instanceof Problem ? e : unavailable();
  } finally {
    busy = false;
  }
}
