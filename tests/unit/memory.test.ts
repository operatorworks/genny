import { expect, it } from "vitest";
import { memoryGuard } from "../../apps/server/src/inference/memory.js";

it("reserves headroom for the measured working set, then monitors only the reserve", () => {
  let gib = 71;
  const guard = memoryGuard(
    35,
    () => `MemFree: 1 kB\nMemAvailable:    ${gib * 1024 * 1024} kB\n`,
  );
  expect(guard.admit(0)).toBe(true);
  expect(guard.admit(0, true)).toBe(true);
  expect(guard.admit(1)).toBe(false);
  gib = 70;
  expect(guard.admit(0, true)).toBe(false);
  gib = 85;
  expect(guard.admit(10)).toBe(true);
  gib = 36;
  expect(guard.admit(0)).toBe(false);
  expect(guard.running()).toBe(true);
  gib = 35;
  expect(guard.running()).toBe(false);
});
it("fails closed on invalid configuration and missing measurements", () => {
  expect(() => memoryGuard(NaN)).toThrow();
  expect(memoryGuard(35, () => "MemFree: 100000000 kB").admit(0)).toBe(false);
  expect(
    memoryGuard(35, () => {
      throw Error();
    }).running(),
  ).toBe(false);
});
