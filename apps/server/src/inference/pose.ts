import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import sharp from "sharp";
import { Problem } from "../common.js";

export async function poseGuide(image: Buffer) {
  const python = process.env.GENNY_POSE_PYTHON;
  if (!python) {
    // Portable outline for installations without the landmark detector.
    const reduced = await sharp(image)
      .greyscale()
      .resize(96, 96, { fit: "inside" })
      .blur(1)
      .png()
      .toBuffer();
    return sharp(reduced)
      .convolve({
        width: 3,
        height: 3,
        kernel: [-1, -1, -1, -1, 8, -1, -1, -1, -1],
        scale: 1,
      })
      .negate()
      .resize(512, 512, { fit: "inside" })
      .png()
      .toBuffer();
  }
  return new Promise<Buffer>((resolve, reject) => {
    const child = execFile(
      python,
      [
        "-IB",
        fileURLToPath(new URL("../../../../deploy/pose.py", import.meta.url)),
      ],
      {
        env: {
          PATH: "/usr/bin:/bin",
          OPENBLAS_NUM_THREADS: "1",
          OMP_NUM_THREADS: "1",
        },
        encoding: "buffer",
        timeout: 30000,
        killSignal: "SIGKILL",
        maxBuffer: 1024 * 1024,
      },
      (err, out) => {
        if (err?.code === 2)
          return reject(
            new Problem(
              422,
              "pose",
              "No clear pose found. Choose another photo or select Full pose photo.",
            ),
          );
        if (err || !out.length)
          return reject(
            new Problem(
              503,
              "pose",
              "Pose extraction failed. Try again or select Full pose photo.",
            ),
          );
        resolve(out);
      },
    );
    child.stdin!.on("error", () => {});
    child.stdin!.end(image);
  });
}
