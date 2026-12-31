import { Worker } from "node:worker_threads";
import sharp from "sharp";
import { BOARD_RENDERER, type Board, type PoseScene } from "@genny/contracts";
import { projection } from "@genny/pose3d";
import { digest, Problem } from "../common.js";
import { portraitSamples } from "./portrait.js";
import type { RasterInput, rasterize } from "./raster3d.js";

// Queue.prepareBoard holds the single-flight guard until termination. Keep
// the worker entry point identical in the compiled service and source tests.
async function draw(input: RasterInput) {
  const worker = new Worker(
    new URL("../../dist/inference/rasterWorker.js", import.meta.url),
    {
      workerData: input,
      execArgv: [],
    },
  );
  try {
    return await new Promise<ReturnType<typeof rasterize>>(
      (resolve, reject) => {
        const timeout = setTimeout(
          () =>
            reject(
              new Problem(
                503,
                "render_timeout",
                "Rendering took too long. Retry or adjust the framing.",
              ),
            ),
          30000,
        );
        worker.once("message", resolve);
        worker.once("error", reject);
        worker.once("exit", () => {
          clearTimeout(timeout);
          reject(
            new Problem(
              503,
              "render_exit",
              "Rendering stopped. Retry the pose.",
            ),
          );
        });
      },
    );
  } finally {
    await worker.terminate();
  }
}
export async function renderBoard(
  scene: PoseScene,
  photo: (id: string) => Buffer,
  { width, height }: { width: number; height: number },
  side: number,
) {
  if (
    !Number.isSafeInteger(width) ||
    width < 1 ||
    width !== height ||
    width * height > 25_000_000
  )
    throw new Problem(
      422,
      "board_size",
      "Choose a qualified square edit frame.",
    );
  const samples = await Promise.all(
    scene.figures.map((f) => portraitSamples(photo(f.id))),
  );
  const { bounds, rgb, cells, contacts, targets } = await draw({
    scene,
    width,
    side,
    portraits: samples.map((s) => s.pixels),
  });
  const missing = cells.findIndex((c) => c.width < 1 || c.height < 1);
  if (missing !== -1)
    throw new Problem(
      422,
      "coverage",
      "Figure " +
        scene.figures[missing].label +
        " is fully covered or outside the shot. Reframe, reveal or remove it.",
    );
  for (const o of scene.objects ?? [])
    if (!bounds.has(o.id))
      throw new Problem(
        422,
        "coverage",
        JSON.stringify(o.label) +
          " is fully covered or outside the shot. Reveal or remove it.",
      );
  const bytes = await sharp(rgb, { raw: { width, height, channels: 3 } })
    .png()
    .toBuffer();
  const { scale, offsetX, offsetY } = projection(scene, side);
  const board: Board = {
    kind: "board",
    renderer: BOARD_RENDERER,
    geometryHash: digest(scene),
    preparedHash: digest(bytes),
    width,
    height,
    guide: { left: 0, top: 0, width, height },
    k: width / side,
    scale,
    offsetX,
    offsetY,
    cells,
    targets,
    contacts,
  };
  const colors = new Map(
    scene.figures.map((f, i) => [f.id, samples[i].sleeve]),
  );
  return { board, bytes, colors, bounds };
}
