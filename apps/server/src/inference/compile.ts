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

function shoulderPositions(board: Board) {
  return board.targets.map(({ figureId, points }) => {
    const a = points[11]!,
      b = points[12]!;
    const x = ((a[0] + b[0]) * board.k) / 2;
    const y = ((a[1] + b[1]) * board.k) / 2;
    const fraction = x / board.width;
    return {
      figureId,
      x: Math.round(x),
      y: Math.round(y),
      position: fraction < 0.33 ? "left" : fraction > 0.67 ? "right" : "center",
    };
  });
}

type Shoulder = ReturnType<typeof shoulderPositions>[number];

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
  target: Shoulder,
  positions: Shoulder[],
  colors: ReadonlyMap<string, string>,
  hasChanges: boolean,
) {
  const { x, y, position, figureId } = target;
  const group = positions.filter((p) => p.position === position);
  const column = group.filter((p) => p.x === x);
  if (
    hasChanges &&
    column.some(
      (p) =>
        p.y === y &&
        p.figureId !== figureId &&
        colors.get(p.figureId) === colors.get(figureId),
    )
  )
    throw new Problem(
      422,
      "ambiguous_position",
      "Separate overlapping shoulders before directing individual changes.",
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
  { board, colors }: { board: Board; colors: ReadonlyMap<string, string> },
) {
  const lines = [
    "Retouch this rough photo composite into a seamless realistic photograph. Redraw touching hands as a relaxed natural grip with fingers curling around the other palm. Give the trousers realistic folds from the hips through the thighs. Blend the sleeves and shadows. Keep every person's exact face, hairstyle, body shape, clothing, position and pose. Keep the same framing and scale. Apply only the following changes.",
  ];
  const directed = bindings.some(
    (b) => Object.keys(b.overrides ?? {}).length > 0,
  );
  if (directed) lines.push(freeText);
  const positions = shoulderPositions(board);
  for (const f of scene.figures) {
    const target = positions.find((p) => p.figureId === f.id)!;
    if (!directed) {
      lines.push(f.label + " (" + target.position + ")");
      continue;
    }
    const color = colors.get(f.id);
    if (!color)
      throw new Problem(422, "portrait", "Review the missing portrait.");
    const changes = Object.entries(
      bindings.find((b) => b.figureId === f.id)!.overrides ?? {},
    );
    const location = describePosition(
      target,
      positions,
      colors,
      changes.length > 0,
    );
    const person = f.label + " (the " + location + " wearing " + color + ")";
    if (changes.length === 0)
      lines.push(
        "Keep " +
          person +
          " exactly as shown, including their original face, hair, build and clothing.",
      );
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
