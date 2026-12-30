import type { StyleSelection } from "@genny/contracts";
export const stylePresets = [
  {
    name: "HD anime",
    text: "High-definition anime rendering, fine tapered outlines, sharply grouped cel shadows, clean gradients and precise highlight shapes.",
  },
  {
    name: "Magic: The Gathering — Painterly",
    text: "Epic fantasy oil illustration, layered translucent glazes, broad textured brushstrokes, lost and found edges, atmospheric depth and richly modeled forms.",
  },
  {
    name: "Magic: The Gathering — Illustrative",
    text: "Detailed fantasy illustration, crisp ink contours, graphic silhouettes, intricate hatching, ornamental surface detail and sharply separated color shapes.",
  },
  {
    name: "Photorealistic",
    text: "Natural photographic rendering, physically plausible materials, fine surface texture, realistic reflections and restrained optical detail.",
  },
  {
    name: "Watercolor",
    text: "Transparent pigment washes, soft bleeding edges, granulated shadows and visible cold-pressed paper.",
  },
  {
    name: "Ink drawing",
    text: "Expressive black pen marks, fine crosshatching and open white paper.",
  },
  {
    name: "Oil painting",
    text: "Thick impasto, palette knife ridges, broken color and visible canvas weave.",
  },
  {
    name: "Graphic novel",
    text: "Bold black silhouettes, decisive contour weights, flat spot colors and sparse halftone shading.",
  },
  {
    name: "Pixel art",
    text: "Deliberate square pixel clusters, compact palette, stepped outlines and hand-placed dithering.",
  },
  {
    name: "Stylized 3D",
    text: "Sculpted forms, softly rounded bevels, tactile materials and smooth ambient shading.",
  },
  {
    name: "Gouache",
    text: "Opaque matte pigment, dry brush edges, flat overlapping shapes and muted paper texture.",
  },
  {
    name: "Colored pencil",
    text: "Fine layered pencil strokes, waxy burnished highlights and visible paper tooth.",
  },
] as const satisfies readonly StyleSelection[];
