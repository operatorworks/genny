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
  expect(a.board.guide).toEqual({ left: 0, top: 64, width: 384, height: 384 });
  expect((await sharp(a.bytes).metadata()).channels).toBe(3);
  photos.reverse();
  const b = await draw();
  const crop = (buf: Buffer, left: number, width: number) =>
    sharp(buf).extract({ left, width, top: 0, height: 512 }).raw().toBuffer();
  expect(
    (await crop(a.bytes, 0, 384)).equals(await crop(b.bytes, 0, 384)),
  ).toBe(true);
  const centers = async (bytes: Buffer) =>
    Promise.all(
      a.board.cells.map(({ top, height }) =>
        sharp(bytes)
          .extract({
            left: 448,
            top: top + Math.floor(height / 2),
            width: 1,
            height: 1,
          })
          .raw()
          .toBuffer(),
      ),
    );
  expect(await centers(b.bytes)).toEqual((await centers(a.bytes)).reverse());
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
