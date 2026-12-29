import { unbindPhoto } from "./draft.js";
import {
  imageIds,
  describesPerson,
  castSubject,
  maxPersonChars,
  maxSignatureChars,
  castTraitRoles,
  blockedCastRoles,
  Interaction,
  type Asset,
  type Cast,
  type RecipeDraft,
} from "@genny/contracts";

export const interactionLabels: Record<Interaction, string> = {
  hug: "Hugging",
  kiss: "Kissing on the lips",
  hands: "Holding hands",
};

export function slotLabel(index: number, count: number): string {
  if (count === 2) return index === 0 ? "Left person" : "Right person";
  if (count === 3) {
    if (index === 0) return "Left person";
    if (index === 1) return "Middle person";
    return "Right person";
  }
  return "Person " + (index + 1);
}

function slotExample(index: number, count: number): string {
  if (index === 0) {
    return "e.g. Woman in her 30s, dark curly hair, green coat, holding a coffee cup";
  }
  if (count === 3 && index === 1) {
    return "e.g. Man in a denim jacket, round glasses, laughing and leaning forward";
  }
  return "e.g. Older man with silver beard, charcoal sweater, hands in pockets, looking left";
}

function summarize(text: string): string {
  const clean = text.trim().replace(/\s+/g, " ");
  return clean.length > 36 ? clean.slice(0, 35) + "…" : clean;
}

export function castIssues(draft: RecipeDraft): string[] {
  const { cast } = draft;
  if (!cast) return [];
  const issues: string[] = [];

  if (draft.character.length > 1) {
    issues.push(
      "Cast mode supports at most one character photo. Remove extra character photos.",
    );
  }

  const blocked = blockedCastRoles.filter((r) => imageIds(draft, r).length > 0);
  if (blocked.length > 0) {
    issues.push(
      `Cast mode doesn’t support ${blocked.join(", ")} photos. Remove them and describe those details in each person’s row.`,
    );
  }

  const emptySlots = cast.people
    .map((p, i) => (describesPerson(p) ? "" : slotLabel(i, cast.people.length)))
    .filter(Boolean);
  if (emptySlots.length > 0) {
    issues.push(`Describe every person (${emptySlots.join(", ")}).`);
  }

  return issues;
}

export function CastEditor({
  draft,
  assets,
  locked,
  onChange,
}: {
  draft: RecipeDraft;
  assets: Asset[];
  locked: boolean;
  onChange: (cast: Cast | undefined) => void;
}) {
  const { cast } = draft;
  const characterCount = draft.character.length;
  const hasSingleCharacter = characterCount === 1;
  const characterAsset = hasSingleCharacter
    ? assets.find((a) => a.id === draft.character[0])
    : undefined;
  const characterName = characterAsset?.name ?? "Character photo";

  if (!cast) {
    if (locked) return null;
    return (
      <button
        type="button"
        className="cast-add"
        onClick={() => onChange({ people: ["", ""] })}
      >
        + Add people
      </button>
    );
  }

  const effectivePhotoIndex = hasSingleCharacter
    ? castSubject(cast)
    : undefined;
  const { people } = cast;

  function arrange(order: (number | null)[]) {
    const next = order.map((i) => (i === null ? "" : people[i]));
    const photoIndex =
      effectivePhotoIndex === undefined
        ? -1
        : order.indexOf(effectivePhotoIndex);
    onChange(
      photoIndex < 0
        ? unbindPhoto({ ...cast, people: next })
        : { ...cast, people: next, photoIndex },
    );
  }

  function swap(a: number, b: number) {
    const order = people.map((_, i) => i);
    [order[a], order[b]] = [order[b], order[a]];
    arrange(order);
  }

  function removePerson(index: number) {
    const bound = effectivePhotoIndex === index;
    const warning = bound
      ? " The photo will move to the left person and distinctive features will clear."
      : "";
    if (
      (bound || people[index].trim()) &&
      !window.confirm("Remove this person?" + warning)
    )
      return;
    arrange(people.map((_, i) => i).filter((i) => i !== index));
  }

  function removeCast() {
    if (
      (people.some((p) => p.trim()) || cast?.signature?.trim()) &&
      !window.confirm(
        "Discard all person descriptions and distinctive features?",
      )
    )
      return;
    onChange(undefined);
  }

  const signature = cast.signature ?? "";

  return (
    <div className="cast-editor" role="group" aria-label="People">
      <div className="cast-header">
        <strong>People · left to right</strong>
        <button type="button" className="cast-action" onClick={removeCast}>
          Remove people
        </button>
      </div>
      <small className="cast-note">
        Describe two or three adults. Use Prompt for the setting and shared
        action.
      </small>

      {people.length === 2 && (
        <label>
          Interaction
          <select
            value={cast.interaction ?? ""}
            onChange={(e) =>
              onChange({
                ...cast,
                interaction: e.target.value
                  ? Interaction.parse(e.target.value)
                  : undefined,
              })
            }
          >
            <option value="">Separate actions</option>
            {Interaction.options.map((value) => (
              <option key={value} value={value}>
                {interactionLabels[value]}
              </option>
            ))}
          </select>
        </label>
      )}
      {!locked && (
        <small className="cast-note">
          {cast.interaction === "hands"
            ? hasSingleCharacter
              ? "Waist-up view with both faces and joined hands."
              : "Upper-body portrait with hands clasped at chest height."
            : cast.interaction === "hug"
              ? hasSingleCharacter
                ? "Close embrace with arms around each other."
                : "Cheek-to-cheek portrait with both faces visible."
              : cast.interaction === "kiss"
                ? "Close kiss with both faces turned inward."
                : hasSingleCharacter
                  ? "Each person has a separate position."
                  : "The group fills the foreground against a soft, quiet background."}
        </small>
      )}
      {cast.people.map((person, index) => {
        const label = slotLabel(index, cast.people.length);
        const rowId = "cast-person-" + index;
        const isBound = hasSingleCharacter && effectivePhotoIndex === index;
        const over = person.length > maxPersonChars;
        return (
          <div key={index}>
            {!cast.interaction && cast.people.length === 2 && index === 1 && (
              <button
                type="button"
                className="cast-middle"
                onClick={() => arrange([0, null, 1])}
              >
                + Add middle person
              </button>
            )}
            <div className="cast-row">
              <div className="cast-row-head">
                <div className="cast-row-title">
                  <label htmlFor={rowId}>{label}</label>
                  {isBound && <span className="cast-badge">Photo</span>}
                </div>
                <div className="cast-row-controls">
                  <button
                    type="button"
                    aria-label={"Move " + label.toLowerCase() + " earlier"}
                    title="Move earlier"
                    disabled={index === 0}
                    onClick={() => swap(index, index - 1)}
                  >
                    ↑
                  </button>
                  <button
                    type="button"
                    aria-label={"Move " + label.toLowerCase() + " later"}
                    title="Move later"
                    disabled={index === cast.people.length - 1}
                    onClick={() => swap(index, index + 1)}
                  >
                    ↓
                  </button>
                  {cast.people.length > 2 && (
                    <button
                      type="button"
                      aria-label={"Remove " + label.toLowerCase()}
                      title="Remove person"
                      onClick={() => removePerson(index)}
                    >
                      ×
                    </button>
                  )}
                </div>
              </div>
              <textarea
                id={rowId}
                rows={2}
                maxLength={maxPersonChars}
                placeholder={
                  cast.interaction
                    ? index === 0
                      ? "e.g. A woman in a yellow coat"
                      : "e.g. A man in a navy sweater"
                    : slotExample(index, cast.people.length)
                }
                value={person}
                onChange={(e) =>
                  onChange({
                    ...cast,
                    people: people.map((p, i) =>
                      i === index ? e.target.value : p,
                    ),
                  })
                }
              />
              <small className={over ? "cast-meta cast-over" : "cast-meta"}>
                {person.length} / {maxPersonChars}
              </small>
            </div>
          </div>
        );
      })}

      {hasSingleCharacter && (
        <div className="cast-photo">
          <label htmlFor="cast-photo-index" className="cast-photo-label">
            {characterAsset && <img alt="" src={characterAsset.imageUrl} />}
            <span>Use {characterName} for</span>
          </label>
          <select
            id="cast-photo-index"
            value={String(effectivePhotoIndex)}
            onChange={(e) =>
              onChange({ ...cast, photoIndex: Number(e.target.value) })
            }
          >
            {cast.people.map((person, index) => (
              <option key={index} value={String(index)}>
                {slotLabel(index, cast.people.length)}
                {person.trim() ? " — " + summarize(person) : ""}
              </option>
            ))}
          </select>
          <label htmlFor="cast-signature">
            Distinctive features (optional)
          </label>
          <input
            id="cast-signature"
            type="text"
            maxLength={maxSignatureChars}
            placeholder="e.g. round glasses, freckles, silver nose ring"
            value={signature}
            onChange={(e) =>
              onChange({
                ...cast,
                signature: e.target.value.trim() ? e.target.value : undefined,
              })
            }
          />
          <small
            className={
              signature.length > maxSignatureChars
                ? "cast-meta cast-over"
                : "cast-meta"
            }
          >
            Short visible features for {characterName} · {signature.length} /{" "}
            {maxSignatureChars}
          </small>
        </div>
      )}

      <small className="cast-note cast-scope-note">
        Use up to one character photo. Describe poses, clothes and props in each
        row. Saved {new Intl.ListFormat("en").format(castTraitRoles)} prompts
        apply to the{" "}
        {hasSingleCharacter ? "person with the photo" : "left person"}.
      </small>
    </div>
  );
}
