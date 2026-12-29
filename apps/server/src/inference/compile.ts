import { randomInt } from "node:crypto";
import { Directives } from "@genny/contracts";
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
  profile: Profile,
  directives?: string[],
  exclude: string[] = [],
  refine = false,
) {
  const chosen = refine ? [] : (directives ?? draw(exclude));
  if (
    refine
      ? directives?.length
      : !Directives.safeParse(chosen).success ||
        chosen.some((d) => d.trim() !== d || exclude.includes(d))
  )
    throw new Problem(
      422,
      "directives",
      "Use four distinct new directives for a grid and none for a refinement.",
    );
  const effectivePrompts = refine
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

export function compileMapped(
  {
    scene,
    bindings,
    freeText,
  }: import("@genny/contracts").Mapped & { freeText: string },
  profile: Profile,
) {
  const lines = [
    "Retouch this rough photo composite into a seamless realistic photograph. Repair the artificial limbs, hands, clothing edges and shadows. Keep every person's exact face, hairstyle, body shape, clothing, position and pose. Keep the same framing and scale. Apply only the following changes.",
  ];
  for (const [i, f] of scene.figures.entries()) {
    const x = (f.joints[11]!.x + f.joints[12]!.x) / 2;
    const changes = Object.entries(bindings[i].overrides ?? {}).map(
      ([trait, value]) => trait + " = " + value,
    );
    lines.push(
      f.label +
        " (" +
        (x < 0.33 ? "left" : x > 0.67 ? "right" : "center") +
        ")" +
        (changes.length ? ": " + changes.join(", ") : ""),
    );
  }
  lines.push(freeText);
  return compile(lines.join("\n"), profile, [], [], true);
}
