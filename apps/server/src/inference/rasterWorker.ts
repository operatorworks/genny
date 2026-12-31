import { parentPort, workerData } from "node:worker_threads";
import { rasterize } from "./raster3d.js";

const result = rasterize(workerData);
parentPort!.postMessage(result, [result.rgb.buffer]);
