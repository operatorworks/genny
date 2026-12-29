import { expect, test } from "vitest";
import sharp from "sharp";
// @ts-expect-error standalone Spark proof
import { blendDetails } from "../grip-study.mjs";

test("local refinements stay within separate feathered circles", async () => {
  const frame = (background: string) =>
    sharp({ create: { width: 512, height: 512, channels: 3, background } })
      .png()
      .toBuffer();
  const parent = await frame("black");
  const first = {
    bytes: await frame("white"),
    left: 0,
    top: 0,
    size: 80,
    radius: 28,
    feather: 7,
  };
  const second = { ...first, left: 432, top: 432, bytes: await frame("red") };
  const data = await sharp(await blendDetails(parent, [first, second]))
    .raw()
    .toBuffer();
  const pixel = (x: number, y: number) =>
    data.subarray((y * 512 + x) * 3, (y * 512 + x + 1) * 3).toString("hex");
  expect(pixel(40, 40)).toBe("ffffff");
  expect(pixel(472, 472)).toBe("ff0000");
  expect(pixel(68, 40)).toBe("000000");
  expect(pixel(65, 65)).toBe("000000");
  const edge = data[(40 * 512 + 64) * 3];
  expect(edge).toBeGreaterThan(0);
  expect(edge).toBeLessThan(255);
  await expect(blendDetails(parent, [first, first])).rejects.toThrow(
    "overlapping",
  );
  await expect(
    blendDetails(parent, [{ ...second, left: 433 }]),
  ).rejects.toThrow();
});

test("shoulder masks preserve neutral wall but allow a hand to cover it", async () => {
  const frame = (background: string) =>
    sharp({ create: { width: 512, height: 512, channels: 3, background } })
      .png()
      .toBuffer();
  const patch = {
    left: 0,
    top: 0,
    size: 112,
    radius: 34,
    feather: 7,
    protectBackdrop: true,
  };
  const parent = await frame("#bbbbbb");
  const data = await sharp(
    await blendDetails(parent, [
      { ...patch, bytes: await frame("#aaaaaa") },
      { ...patch, left: 112, bytes: await frame("#aa6633") },
    ]),
  )
    .raw()
    .toBuffer();
  const at = (x: number) =>
    data.subarray((56 * 512 + x) * 3, (56 * 512 + x + 1) * 3).toString("hex");
  expect(at(56)).toBe("bbbbbb");
  expect(at(168)).toBe("aa6633");
});
