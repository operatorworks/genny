import { roleName, type Cast, type SavedPrompt } from "@genny/contracts";

type Trait = Pick<SavedPrompt, "role" | "text">;
function describe({ role, text }: Trait) {
  return roleName(role) + ": " + text;
}

function sentence(text: string) {
  const value = text.trim().replace(/\s+/g, " ");
  return /[.!?]$/.test(value) ? value : value + ".";
}

export function renderCast(
  scene: string,
  cast: Cast,
  image?: number,
  traits: Trait[] = [],
) {
  if (cast.interaction)
    return renderPair(scene, cast, cast.interaction, image, traits);
  const { people, photoIndex = 0, signature } = cast;
  const positions =
    people.length === 2 ? ["left", "right"] : ["left", "center", "right"];
  const lines = [
    `Count: exactly ${people.length} adults, left to right, visually separated, no extra people.`,
  ];
  if (scene.trim()) lines.push("Scene: " + sentence(scene));
  const others: string[] = [];
  people.forEach((description, i) => {
    const person = "Person " + (i + 1);
    const assigned = i === photoIndex;
    let tag = positions[i];
    if (image !== undefined) {
      tag += assigned ? `, image ${image} identity` : ", new distinct face";
      if (!assigned) others.push(person);
    }
    const parts = [`${person} (${tag}): ${sentence(description)}`];
    if (assigned) {
      if (image !== undefined && signature)
        parts.push("Keep " + sentence(signature));
      parts.push(...traits.map((t) => sentence(describe(t))));
    }
    lines.push(parts.join(" "));
  });
  lines.push(
    image === undefined
      ? "Separation: Give each person a distinct face and keep clothes and gestures locked to their own slot."
      : `Identity: Bind image ${image} exclusively to Person ${photoIndex + 1}; ${others.join(" and ")} must not resemble image ${image}. Keep clothes and gestures locked to each person.`,
  );
  return lines.join("\n");
}

const contact = {
  hug: {
    lead: "Two adults in a close reciprocal embrace within one continuous frame",
    bridge:
      "their arms mutually wrapped around each other and hands naturally resting on each other in clear view",
  },
  kiss: {
    lead: "Two adults sharing a close mutual kiss within one continuous frame",
    bridge:
      "turned inward toward each other with their lips clearly touching and faces naturally aligned",
  },
  hands: {
    lead: "Exactly two adults close side by side holding hands, both faces and their joined hands clearly visible together in one waist-up shot, nobody else in frame",
    bridge:
      "their inner arms meeting naturally at the center with fingers clearly interlocked in view",
  },
};

function renderPair(
  scene: string,
  cast: Cast,
  action: keyof typeof contact,
  image: number | undefined,
  traits: Trait[],
) {
  const { people, photoIndex = 0, signature } = cast;
  const { lead, bridge } = contact[action];
  const descriptions = people.map((text, i) => {
    const person = text
      .trim()
      .replace(/\s+/g, " ")
      .replace(/[.!?]+$/, "");
    if (i !== photoIndex) return person;
    const details = traits.map(describe);
    if (image !== undefined) {
      const identity = traits.some((t) => t.role === "hair")
        ? "face and distinctive details"
        : "face, hair, and distinctive details";
      details.unshift(
        `the only person preserving the exact ${identity} from image ${image}, dressed as described`,
      );
      if (signature) details.push("keep " + signature);
    }
    return details.length
      ? person + " (" + details.join("; ").replace(/\s+/g, " ") + ")"
      : person;
  });
  let text = `${lead}: on the left is ${descriptions[0]}, and on the right is ${descriptions[1]}, ${bridge}. Keep each person's exact described clothing and natural anatomically connected pose.`;
  if (image !== undefined)
    text += ` The person on the ${photoIndex === 0 ? "right" : "left"} has a completely distinct face unrelated to image ${image}.`;
  if (scene.trim()) text += " Setting: " + sentence(scene);
  return text;
}
