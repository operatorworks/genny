import {
  castSubject,
  roleName,
  type Cast,
  type SavedPrompt,
} from "@genny/contracts";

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
  const { people, signature } = cast;
  const photoIndex = castSubject(cast);
  const positions =
    people.length === 2 ? ["left", "right"] : ["left", "center", "right"];
  const lines = [
    image === undefined
      ? `Count: exactly ${people.length} distinct adults, the only subjects in the entire frame, close together in the foreground of one continuous scene, left to right.`
      : `Count: exactly ${people.length} adults, left to right, visually separated, no extra people.`,
  ];
  const setting = scene.trim() ? sentence(scene) : "";
  if (image === undefined)
    lines.push(
      "Scene: " +
        (setting ? setting + " " : "") +
        "One shared, quiet, completely unoccupied setting with clear empty background space from edge to edge, softly out of focus behind them.",
    );
  else if (setting) lines.push("Scene: " + setting);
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
  const { people, signature } = cast;
  const photoIndex = castSubject(cast);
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
  if (image === undefined) {
    const [left, right] = descriptions;
    const setting = scene.trim() ? sentence(scene) + " " : "";
    if (action === "hands")
      return `Square upper-body portrait showing two adults with complete heads and faces in full view from the tops of their heads down through their chests, with open space above both heads. ${setting}Standing side by side, ${left} is on the left and ${right} is on the right, with both full heads and faces clearly visible in the upper half of the square frame. Between their shoulders at chest and shoulder height, they raise a single pair of clasped hands together directly below their faces so both complete heads, their clothing, and their raised clasped hands fit naturally in one compact portrait.`;
    if (action === "hug")
      return `A warm portrait of exactly two adults, both faces fully visible to the camera, cheek to cheek in a close hug. ${setting}On the left is ${left}. On the right is ${right}. They smile gently with their arms wrapped around each other in a mutual embrace, their faces side by side in the same frame.`;
  }
  let text = `${lead}: on the left is ${descriptions[0]}, and on the right is ${descriptions[1]}, ${bridge}. Keep each person's exact described clothing and natural anatomically connected pose.`;
  if (image !== undefined)
    text += ` The person on the ${photoIndex === 0 ? "right" : "left"} has a completely distinct face unrelated to image ${image}.`;
  if (scene.trim()) text += " Setting: " + sentence(scene);
  return text;
}
