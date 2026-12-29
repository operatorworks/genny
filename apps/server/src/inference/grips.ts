import sharp from "sharp";
import { Command, turbo, type RecipeSnapshot } from "@genny/contracts";
import { digest, Problem } from "../common.js";
import { clothingColor } from "./board.js";

type Point = [number, number];
type Color = [number, number, number];
type Wrist = { figureId: string; joint: number; elbow: Point; wrist: Point };
const fail = () =>
  new Problem(422, "grip", "Review the grip positions and original portraits.");
const distance = (a: Point, b: Point) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const median = (values: number[]) =>
  values.sort((a, b) => a - b)[Math.floor(values.length / 2)];
function pixel(rgb: Buffer, x: number, y: number): Color {
  const offset = (512 * y + x) * 3;
  return [rgb[offset], rgb[offset + 1], rgb[offset + 2]];
}
function sample(rgb: Buffer, x: number, y: number): Color {
  const area: Color[] = [];
  for (let j = y - 5; j <= y + 5; j++)
    for (let i = x - 5; i <= x + 5; i++) area.push(pixel(rgb, i, j));
  return [0, 1, 2].map((c) => median(area.map((p) => p[c]))) as Color;
}
const brightness = ([r, g, b]: Color) => 0.299 * r + 0.587 * g + 0.114 * b;

// Same normalized front-facing head-to-thigh portrait convention as the board.
// Use a cheek on either side to avoid nose highlights and facial hair.
async function appearance(photo: Buffer) {
  const rgb = await sharp(photo, { limitInputPixels: 25000000 })
    .resize(512, 512, { fit: "contain", background: "#dedbd4" })
    .flatten()
    .toColourspace("srgb")
    .raw()
    .toBuffer();
  const shirt = sample(rgb, 256, 275);
  const level = Math.max(
    brightness(sample(rgb, 230, 98)),
    brightness(sample(rgb, 282, 98)),
  );
  const skin =
    level < 125
      ? "deep brown"
      : level < 155
        ? "warm medium brown"
        : level < 175
          ? "light warm beige"
          : "fair";
  return { skin, sleeve: clothingColor(...shirt), level };
}

function warm([r, g, b]: Color) {
  return r - g >= 14 && g >= b && b >= 20 && r <= b * 3.9 && r <= g * 2.12;
}

// Finger creases darken small crops. Measure the upper midtones of the
// exposed hand between the cuffs rather than the shadows below it.
function knuckles(rgb: Buffer, x: number, y: number) {
  const levels: number[] = [];
  for (let j = y - 11; j <= y - 1; j++)
    for (let i = x - 5; i <= x + 5; i++) {
      const p = pixel(rgb, i, j);
      if (warm(p)) levels.push(brightness(p));
    }
  return levels.length >= 20
    ? levels.sort((a, b) => a - b)[Math.floor(0.7 * levels.length)]
    : undefined;
}

// Locate the visible grip close to the two target wrists. Restrict the
// search to warm, moderately saturated pixels to exclude the wall and sleeves.
function locate(rgb: Buffer, a: Point, b: Point): Point {
  const x = Math.round((a[0] + b[0]) / 2),
    y = Math.round((a[1] + b[1]) / 2);
  const xs: number[] = [],
    ys: number[] = [];
  for (let j = Math.max(0, y - 34); j <= Math.min(511, y + 34); j++)
    for (let i = Math.max(0, x - 26); i <= Math.min(511, x + 26); i++) {
      if (!warm(pixel(rgb, i, j))) continue;
      xs.push(i);
      ys.push(j);
    }
  if (xs.length < 48) throw fail();
  return [median(xs), median(ys)];
}

export async function planGripEdits(
  snapshot: RecipeSnapshot,
  parentOutputId: string,
  parent: Buffer,
  portrait: (hash: string) => Buffer,
  { shoulders = false, mirrorGrips = false } = {},
) {
  const { draft, characters, inputs } = snapshot,
    board = inputs[0];
  if (
    !draft.mapped ||
    !characters ||
    board?.kind !== "board" ||
    board.renderer !== "composition-v8" ||
    draft.model !== turbo ||
    snapshot.settings.width !== 512 ||
    snapshot.settings.height !== 512
  )
    throw fail();
  const { data, info } = await sharp(parent, { limitInputPixels: 512 * 512 })
    .removeAlpha()
    .toColourspace("srgb")
    .raw()
    .toBuffer({ resolveWithObject: true });
  if (info.width !== 512 || info.height !== 512) throw fail();
  const wrists: Wrist[] = [];
  for (const { figureId, points } of board.targets)
    for (const joint of [15, 16]) {
      const wrist = points[joint],
        elbow = points[joint - 2];
      if (wrist && elbow) wrists.push({ figureId, joint, wrist, elbow });
    }
  const describe = async <T extends { figureId: string; joint: number }>(
    w: T,
  ) => {
    const binding = draft.mapped!.bindings.find(
      (b) => b.figureId === w.figureId,
    );
    const ref = characters.find(
      (c) => c.asset.id === binding?.characterAssetId,
    );
    if (!ref || binding?.overrides?.outfit) throw fail();
    const bytes = portrait(ref.hash);
    if (digest(bytes) !== ref.hash) throw fail();
    return { ...w, ...(await appearance(bytes)) };
  };
  const plans: {
    center: Point;
    owners: { figureId: string; joint: number; skin: string; sleeve: string }[];
    command: Command;
  }[] = [];
  function add(
    center: Point,
    owners: (typeof plans)[number]["owners"],
    freeText: string,
    instruction: string,
    mirror = false,
  ) {
    const [x, y] = center;
    if (
      x < 56 ||
      y < 56 ||
      x > 456 ||
      y > 456 ||
      plans.some(
        (p) =>
          distance(p.center, center) <
          (p.owners[1].joint < 13 ? 34 : 28) + (owners[1].joint < 13 ? 34 : 28),
      )
    )
      throw fail();
    const command = Command.parse({
      kind: "refine",
      parentOutputId,
      region: {
        ...(mirror ? { mirror: true } : {}),
        left: x - 56,
        top: y - 56,
        size: 112,
      },
      instruction,
      draft: {
        model: turbo,
        character: [],
        scene: [],
        pose: [],
        savedPromptIds: [],
        freeText,
      },
    });
    plans.push({ center, owners, command });
  }
  const used = new Set<Wrist>();
  for (const [i, a] of wrists.entries())
    for (const b of wrists.slice(i + 1)) {
      if (a.figureId === b.figureId || distance(a.wrist, b.wrist) > 12)
        continue;
      if (used.has(a) || used.has(b)) throw fail();
      used.add(a);
      used.add(b);
      const center = locate(data, a.wrist, b.wrist);
      const [left, right] = (
        await Promise.all([describe(a), describe(b)])
      ).sort((l, r) => l.elbow[0] - r.elbow[0]);
      if (left.elbow[0] === right.elbow[0]) throw fail();
      // Match the visible knuckles to a portrait only when tones are
      // distinct. Keep the board depth order for ambiguous matches.
      const order = draft.mapped.scene.order;
      const visible = knuckles(data, ...center);
      const nearerLeft =
        visible !== undefined &&
        Math.abs(visible - left.level) < Math.abs(visible - right.level);
      const front = (
        visible !== undefined && Math.abs(left.level - right.level) > 35
          ? nearerLeft
          : order.indexOf(left.figureId) > order.indexOf(right.figureId)
      )
        ? left
        : right;
      const back = front === left ? right : left;
      const cuff = (hand: typeof left) =>
        hand.sleeve +
        " sleeve on the " +
        ((hand === left) !== mirrorGrips ? "left" : "right");
      const freeText =
        "Photographic close-up of two adults holding hands. A " +
        left.skin +
        " hand extends from the " +
        cuff(left) +
        " and a " +
        right.skin +
        " hand extends from the " +
        cuff(right) +
        ".";
      const instruction =
        "Reconstruct both hands from the cuffs down as a realistic relaxed handhold. One hand cups the other, with four smooth gently curved fingers side by side and a visible thumb. The visible back of the hand attached to the " +
        cuff(front) +
        " has " +
        front.skin +
        " skin. The fingers wrapping around it from below belong to the " +
        cuff(back) +
        " and have " +
        back.skin +
        " skin. Keep both cuffs and framing fixed.";
      const owners = [left, right].map(({ figureId, joint, skin, sleeve }) => ({
        figureId,
        joint,
        skin,
        sleeve,
      }));
      add(center, owners, freeText, instruction, mirrorGrips);
    }
  if (shoulders) {
    for (const w of wrists) {
      if (used.has(w)) continue;
      const nearby = board.targets
        .filter((t) => t.figureId !== w.figureId)
        .flatMap(({ figureId, points }) =>
          [11, 12].flatMap((joint) => {
            const point = points[joint];
            return point && distance(w.wrist, point) <= 36
              ? [{ figureId, joint, point }]
              : [];
          }),
        );
      if (nearby.length === 0) continue;
      if (nearby.length !== 1) throw fail();
      const hand = await describe(w),
        shoulder = await describe(nearby[0]);
      const center: Point = [
        Math.round((w.wrist[0] + shoulder.point[0]) / 2),
        Math.round((w.wrist[1] + shoulder.point[1]) / 2),
      ];
      const direction = shoulder.point[0] < w.elbow[0] ? "left" : "right";
      const owners = [hand, shoulder].map(
        ({ figureId, joint, skin, sleeve }) => ({
          figureId,
          joint,
          skin,
          sleeve,
        }),
      );
      add(
        center,
        owners,
        `Photographic detail of one ${hand.skin} hand extending from a ${hand.sleeve} sleeve and resting gently on another adult's ${shoulder.sleeve} shirt.`,
        `Show the back of the relaxed hand, wrist aligned with the ${hand.sleeve} cuff. The palm lies flat against the front of the ${shoulder.sleeve} shoulder. Four distinct, softly curved fingers point ${direction} along the fabric toward the collar. The thumb rests below. Keep the skin ${hand.skin}. Keep the arm position, clothing and framing fixed.`,
      );
    }
  }
  return plans;
}
