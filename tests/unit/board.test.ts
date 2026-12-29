import { expect, test } from "vitest";
import sharp from "sharp";
import { PoseScene } from "@genny/contracts";
import { scene, portraits } from "../fixtures/scene.js";
import { renderBoard } from "../../apps/server/src/inference/board.js";

test.each([
  [100, 200],
  [200, 100],
  [300, 300],
])("fixed contain and crossed swaps %i x %i", async (w, h) => {
  const s = scene(w, h, 3),
    photos = await portraits();
  s.figures[0].joints[15]!.x = 0.9;
  s.figures[1].joints[13]!.visible = false;
  const draw = () =>
    renderBoard(
      s,
      (id) => photos[s.order.indexOf(id)],
      { width: 512, height: 512 },
      512,
    );
  const a = await draw();
  expect(a.board.targets[1].points[13]).toBeNull();
  expect(a.board.targets[0].points[15]).toEqual(
    [
      256 + (0.4 * 512 * w) / Math.max(w, h),
      256 - (0.05 * 512 * h) / Math.max(w, h),
    ].map((v) => expect.closeTo(v)),
  );
  expect(a.board.guide).toEqual({ left: 0, top: 0, width: 512, height: 512 });
  expect((await sharp(a.bytes).metadata()).channels).toBe(3);
  photos.reverse();
  const b = await draw();
  expect(b.board.targets).toEqual(a.board.targets);
  expect(b.board.cells).toEqual(a.board.cells);
  expect(b.board.renderer).toBe("composition-v7");
  expect(b.board.preparedHash).not.toBe(a.board.preparedHash);
  photos.reverse();
  expect((await draw()).bytes.equals(a.bytes)).toBe(true);
});
test("rejects duplicate figures, missing torsos and malformed coordinates", () => {
  const s = scene();
  s.figures[0].joints[11] = null;
  expect(PoseScene.safeParse(s).success).toBe(false);
  const t = scene();
  t.figures[0].joints[11]!.x = Infinity;
  expect(PoseScene.safeParse(t).success).toBe(false);
  const u = scene();
  u.figures[1].id = u.figures[0].id;
  expect(PoseScene.safeParse(u).success).toBe(false);
});

test("a seated pose can anchor a support without changing the joint targets", async () => {
  const s = scene(512, 512),
    photos = await portraits();
  const draw = () =>
    renderBoard(
      s,
      (id) => photos[s.order.indexOf(id)],
      { width: 512, height: 512 },
      512,
    );
  const before = await draw();
  s.seat = { left: 0.1, right: 0.9, top: 0.66, floor: 0.87 };
  const after = await draw();
  expect(after.board.targets).toEqual(before.board.targets);
  expect(after.board.preparedHash).not.toEqual(before.board.preparedHash);
  s.foreground = { left: 0.1, right: 0.4, top: 0.69, bottom: 0.9 };
  const occluded = await draw();
  expect(occluded.board.renderer).toBe("composition-v7");
  expect(occluded.board.targets).toEqual(after.board.targets);
  const pixel = await sharp(occluded.bytes)
    .extract({ left: 128, top: 389, width: 1, height: 1 })
    .raw()
    .toBuffer();
  expect(pixel.toString("hex")).toBe("96643d");
  s.seat.floor = 0.4;
  expect(PoseScene.safeParse(s).success).toBe(false);
});
