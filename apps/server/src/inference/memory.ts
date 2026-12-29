import { readFileSync } from "node:fs";

const GiB = 2 ** 30;
// Use the text floor pending dedicated vision measurements.
const visionGiB = 36;

export function memoryGuard(
  reserveGiB: number,
  read = () => readFileSync("/proc/meminfo", "utf8"),
) {
  if (!Number.isSafeInteger(reserveGiB) || reserveGiB <= 0)
    throw new Error("Invalid GENNY_RESERVE_GIB");
  function enough(extraGiB: number) {
    try {
      const available = /^MemAvailable:\s+(\d+) kB$/m.exec(read());
      return (
        !!available &&
        Number(available[1]) * 1024 >= (reserveGiB + extraGiB) * GiB
      );
    } catch {
      return false;
    }
  }
  return {
    // Spark cold measurements peaked at 32.5 GiB for text and 45.8 GiB for edits.
    admit: (inputs: number, vision = false) =>
      enough(vision ? visionGiB : inputs ? 50 : 36),
    running: () => enough(1),
  };
}
