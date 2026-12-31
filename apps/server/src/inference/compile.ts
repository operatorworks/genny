import { swatches } from "@genny/pose3d";
import type { ObjectBounds } from "./raster3d.js";
import { randomInt } from "node:crypto";
import { type Board, Directives, type Mapped } from "@genny/contracts";
import sharp from "sharp";
import { Problem } from "../common.js";
import type { Profile } from "./profiles.js";

const bankV1 = {
  lighting: [
    "soft side lighting",
    "diffuse fill",
    "subtle rim light",
    "gentle bounce light",
  ],
  viewpoint: [
    "eye-level view",
    "slightly elevated view",
    "slightly lower viewpoint",
    "three-quarter view",
  ],
  framing: [
    "balanced framing",
    "off-center composition",
    "foreground emphasis",
    "layered depth",
  ],
};
const bank = bankV1.lighting.flatMap((l) =>
  bankV1.viewpoint.flatMap((v) =>
    bankV1.framing.map((f) => [l, v, f].join(", ")),
  ),
);
function draw(exclude: string[]) {
  const available = bank.filter((d) => !exclude.includes(d));
  return Array.from(
    { length: 4 },
    () => available.splice(randomInt(available.length), 1)[0],
  );
}

export function compile(
  text: string,
  profile: Pick<Profile, "maxPromptBytes">,
  directives?: string[],
  exclude: string[] = [],
  singlePrompt = false,
) {
  const chosen = singlePrompt ? [] : (directives ?? draw(exclude));
  if (
    singlePrompt
      ? directives?.length
      : !Directives.safeParse(chosen).success ||
        chosen.some((d) => d.trim() !== d || exclude.includes(d))
  )
    throw new Problem(
      422,
      "directives",
      "Use four distinct new directives for a grid and none for a refinement.",
    );
  const effectivePrompts = singlePrompt
    ? [text]
    : chosen.map(
        (d) =>
          text +
          "\nOnly if consistent with the requested pose, scene and other constraints: " +
          d,
      );
  const remainingBytes = effectivePrompts.map(
    (p) => profile.maxPromptBytes - Buffer.byteLength(p),
  );
  if (!text.trim() || remainingBytes.some((b) => b < 0))
    throw new Problem(
      422,
      "prompt_size",
      !text.trim()
        ? "Enter a prompt."
        : `Longest complete prompt exceeds the ${profile.maxPromptBytes} UTF-8 byte limit by ${-Math.min(...remainingBytes)} bytes.`,
    );
  return { directives: chosen, effectivePrompts, remainingBytes };
}

export async function prepare(
  bytes: Buffer,
  profile: Profile,
): Promise<Buffer> {
  const fit = profile.source;
  try {
    const image = sharp(bytes, {
      limitInputPixels: 25_000_000,
      failOn: "warning",
    });
    const { format, width, height, pages } = await image.metadata();
    if (format !== "png" || (pages ?? 1) !== 1) throw Error();
    if (fit && (width !== fit.width || height !== fit.height)) {
      const { data, info } = await image
        .resize({ ...fit, fit: "contain", background: "#ffffff" })
        .png()
        .toBuffer({ resolveWithObject: true });
      if (info.width !== fit.width || info.height !== fit.height) throw Error();
      bytes = data;
    }
  } catch {
    throw new Problem(
      422,
      "input_dimensions",
      "The reference could not be prepared at the qualified dimensions.",
    );
  }
  if (bytes.length > profile.maxBytes)
    throw new Problem(
      422,
      "input_bytes",
      "Choose a smaller reference. The prepared PNG exceeds this profile’s byte limit.",
    );
  return bytes;
}

function cellPositions(board: Board) {
  return board.targets.map(({ figureId }, i) => {
    const cell = board.cells[i];
    const x = cell.left + cell.width / 2,
      y = cell.top + cell.height / 2;
    const fraction = x / board.width;
    return {
      figureId,
      x: Math.round(x),
      y: Math.round(y),
      position: fraction < 0.33 ? "left" : fraction > 0.67 ? "right" : "center",
    };
  });
}

type CellPosition = ReturnType<typeof cellPositions>[number];

function relativePosition(
  values: number[],
  value: number,
  first: string,
  last: string,
) {
  const min = Math.min(...values),
    max = Math.max(...values);
  if (min === max) return "";
  return value === min ? first : value === max ? last : "middle";
}

function describePosition(
  target: CellPosition,
  positions: CellPosition[],
  colors: ReadonlyMap<string, string>,
) {
  const { x, y, position, figureId } = target;
  const group = positions.filter((p) => p.position === position);
  const column = group.filter((p) => p.x === x);
  if (
    column.some(
      (p) =>
        p.y === y &&
        p.figureId !== figureId &&
        (!colors.has(p.figureId) ||
          !colors.has(figureId) ||
          colors.get(p.figureId) === colors.get(figureId)),
    )
  )
    throw new Problem(
      422,
      "ambiguous_position",
      "Separate overlapping figures before directing individual changes.",
    );
  const area = position === "center" ? "in the center" : "on the " + position;
  const horizontal = relativePosition(
    group.map((p) => p.x),
    x,
    "leftmost",
    "rightmost",
  );
  const vertical = relativePosition(
    column.map((p) => p.y),
    y,
    "upper",
    "lower",
  );
  return [vertical, horizontal, "person", area].filter(Boolean).join(" ");
}

export function compileMapped(
  { scene, bindings, freeText }: Mapped & { freeText: string },
  profile: Pick<Profile, "maxPromptBytes">,
  {
    board,
    colors,
    bounds,
  }: {
    bounds?: ReadonlyMap<string, ObjectBounds>;
    board: Board;
    colors: ReadonlyMap<string, string>;
  },
) {
  const instructions = [
    "Retouch this rough photo composite into a seamless realistic photograph.",
  ];
  if (board.contacts.some((c) => c.kind === "clasp"))
    instructions.push(
      "Redraw touching hands as a relaxed natural grip with fingers curling around the other palm.",
    );
  if (board.contacts.some((c) => c.kind === "shoulder"))
    instructions.push(
      "Keep the hand resting gently on the other person's shoulder.",
    );
  if (board.targets.some((t) => t.trousers))
    instructions.push("Give the visible trousers realistic folds.");
  instructions.push(
    "Preserve each visible face, hairstyle, body shape, position and pose. Keep the same framing, scale, cropped limbs and overlap. Apply only the following changes.",
  );
  const lines = [instructions.join(" ")];
  if (scene.objects?.length) {
    lines.push(
      "Keep object placement, scale, orientation and overlap. Replace placeholder colors with natural materials. Coordinates are from the left and top.",
    );
    scene.objects.forEach((o, i) => {
      const anchor = bounds?.get(o.id);
      if (!anchor)
        throw new Problem(
          422,
          "coverage",
          "Reveal or remove " + JSON.stringify(o.label) + ".",
        );
      const percent = (v: number) =>
        +((v * 100) / board.width).toFixed(3) + "%";
      lines.push(
        swatches[i][0] +
          " placeholder at (" +
          percent(anchor.x) +
          ", " +
          percent(anchor.y) +
          ") = " +
          JSON.stringify(o.label) +
          ".",
      );
    });
  }
  const garments = new Map<string, string>();
  for (const { figureId, shirt } of board.targets) {
    const color = colors.get(figureId);
    if (shirt && color) garments.set(figureId, color);
  }
  const directed = bindings.some(
    (b) => Object.keys(b.overrides ?? {}).length > 0,
  );
  if (directed) lines.push(freeText);
  const positions = cellPositions(board);
  for (const f of scene.figures) {
    const target = positions.find((p) => p.figureId === f.id)!;
    if (!directed) {
      lines.push(f.label + " (" + target.position + ")");
      continue;
    }
    const color = garments.get(f.id);
    const changes = Object.entries(
      bindings.find((b) => b.figureId === f.id)!.overrides ?? {},
    );
    const location = describePosition(target, positions, garments);
    const person =
      f.label + " (the " + location + (color ? " wearing " + color : "") + ")";
    if (changes.length === 0)
      lines.push("Keep " + person + " exactly as shown.");
    else
      lines.push(
        "Change ONLY " +
          person +
          ": " +
          changes.map(([trait, value]) => trait + " = " + value).join(", ") +
          ".",
      );
  }
  if (!directed) lines.push(freeText);
  return compile(lines.join("\n"), profile, [], [], true);
}
