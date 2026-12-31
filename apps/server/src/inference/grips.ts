import { projectScene } from "@genny/pose3d";
import sharp from "sharp";
import {
  BOARD_RENDERER,
  gripMasksOverlap,
  gripCropSize,
  gripRadius,
  Command,
  turbo,
  type RecipeSnapshot,
} from "@genny/contracts";
import { digest, Problem } from "../common.js";
import {
  portraitSamples,
  type Color,
  median,
  pixel,
  sample,
} from "./portrait.js";

type Point = [number, number];

type Wrist = {
  figureId: string;
  joint: number;
  elbow: Point;
  wrist: Point;
  depth: number;
};
const fail = () =>
  new Problem(422, "grip", "Review the grip positions and original portraits.");

const brightness = ([r, g, b]: Color) => 0.299 * r + 0.587 * g + 0.114 * b;

// Use a cheek on either side to avoid nose highlights and facial hair.
async function appearance(photo: Buffer) {
  const { pixels: rgb, sleeve } = await portraitSamples(photo);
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
  return { skin, sleeve, level };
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
    board.renderer !== BOARD_RENDERER ||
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
  const projected = projectScene(draft.mapped.scene, 512);
  const wrists: Wrist[] = [];
  for (const { figureId, points, depth, visibility } of board.targets) {
    const signed = projected.find((p) => p.figureId === figureId)!.points;
    for (const joint of [15, 16]) {
      const wrist = points[joint],
        d = depth[joint];
      if (
        !wrist ||
        d === null ||
        visibility[joint] === "hidden" ||
        visibility[joint] === "outside"
      )
        continue;
      const guide = [signed[joint - 2], signed[joint - 4]].find(
        (p) => !p.clipped,
      );
      wrists.push({
        figureId,
        joint,
        wrist,
        depth: d,
        elbow: guide ? [guide.x, guide.y] : wrist,
      });
    }
  }
  type Endpoint = { figureId: string; joint: number };
  const same = (a: Endpoint, b: Endpoint) =>
    a.figureId === b.figureId && a.joint === b.joint;
  const contact = (kind: "clasp" | "shoulder", a: Endpoint, b: Endpoint) =>
    board.contacts.some(
      (c) =>
        c.kind === kind &&
        ((same(a, c.a) && same(b, c.b)) || (same(a, c.b) && same(b, c.a))),
    );
  const fits = ([x, y]: Point) =>
    [x, y].every((n) => n >= gripCropSize / 2 && n <= 512 - gripCropSize / 2);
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
  const masks: { left: number; top: number; radius: number }[] = [];
  function add(
    center: Point,
    owners: (typeof plans)[number]["owners"],
    freeText: string,
    instruction: string,
    mirror = false,
  ) {
    const left = center[0] - gripCropSize / 2,
      top = center[1] - gripCropSize / 2;
    const mask = { left, top, radius: owners[1].joint < 13 ? 34 : gripRadius };
    if (
      left < 0 ||
      top < 0 ||
      left + gripCropSize > 512 ||
      top + gripCropSize > 512 ||
      masks.some((m) => gripMasksOverlap(m, mask))
    )
      throw fail();
    masks.push(mask);
    const command = Command.parse({
      kind: "refine",
      parentOutputId,
      region: {
        ...(mirror ? { mirror: true } : {}),
        left,
        top,
        size: gripCropSize,
      },
      instruction,
      draft: {
        model: turbo,
        character: [],
        scene: [],
        savedPromptIds: [],
        freeText,
      },
    });
    plans.push({ center, owners, command });
  }
  const used = new Set<Wrist>();
  for (const [i, a] of wrists.entries())
    for (const b of wrists.slice(i + 1)) {
      if (!contact("clasp", a, b)) continue;
      if (used.has(a) || used.has(b)) throw fail();
      used.add(a);
      used.add(b);
      const center = locate(data, a.wrist, b.wrist);
      if (!fits(center)) continue;
      const [left, right] = (
        await Promise.all([describe(a), describe(b)])
      ).sort((l, r) => l.elbow[0] - r.elbow[0]);
      if (left.elbow[0] === right.elbow[0]) continue;
      // Match the visible knuckles to a portrait only when tones are
      // distinct. Use wrist depth for ambiguous matches.

      const visible = knuckles(data, ...center);
      const nearerLeft =
        visible !== undefined &&
        Math.abs(visible - left.level) < Math.abs(visible - right.level);
      if (
        (visible === undefined || Math.abs(left.level - right.level) <= 35) &&
        left.depth === right.depth
      )
        continue;
      const front = (
        visible !== undefined && Math.abs(left.level - right.level) > 35
          ? nearerLeft
          : left.depth < right.depth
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
            return point && contact("shoulder", w, { figureId, joint })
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
      if (!fits(center) || shoulder.point[0] === w.elbow[0]) continue;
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
