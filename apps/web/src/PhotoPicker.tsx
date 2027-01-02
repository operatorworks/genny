import { useState } from "react";
import { Asset } from "@genny/contracts";
import { api } from "./api.js";
import { Thumbnail, matchesPhoto } from "./UploadedImages.js";

export async function posePhoto(source: Asset | File, restore: boolean) {
  let result;
  if (source instanceof File) {
    const data = new FormData();
    data.set("name", source.name.slice(0, 120));
    data.set("role", "pose");
    data.set("file", source);
    result = await api("assets", data);
  } else if (source.role === "image") {
    result = await api("assets/" + source.id + "/use", {
      role: "pose",
      ...(restore && { restore: true }),
    });
  } else result = source;
  const asset = Asset.parse(result);
  if (asset.archived || asset.role !== "pose")
    throw Error("Refresh the library and choose an available pose photo.");
  return asset;
}

export function PhotoPicker({
  assets,
  choose,
}: {
  assets: Asset[];
  choose: (asset: Asset) => void;
}) {
  const [query, search] = useState(""),
    [tag, setTag] = useState("");
  const images = assets.filter(
    (a) => !a.archived && (a.role === "image" || a.role === "pose"),
  );
  const tags = [
    ...new Set(images.flatMap((a) => (a.role === "image" ? a.tags : []))),
  ].sort();
  const shown = images.filter((a) =>
    matchesPhoto(a, query, tags.includes(tag) ? [tag] : []),
  );
  return (
    <section className="uploads photo-picker">
      <label>
        Search photos
        <input
          type="search"
          value={query}
          onChange={(e) => search(e.target.value)}
          placeholder="Label or tags"
        />
      </label>
      <div className="row">
        {tags.map((t) => (
          <button
            key={t}
            aria-pressed={tag === t}
            onClick={() => setTag(tag === t ? "" : t)}
          >
            {t}
          </button>
        ))}
      </div>
      {!shown.length && (
        <p>
          {images.length
            ? "No matching photos."
            : "Upload a new photo to get started."}
        </p>
      )}
      <div className="results">
        {shown.map((a) => (
          <button
            key={a.id}
            aria-label={
              a.name +
              " · " +
              (a.role === "image" ? "Uploaded image" : "Pose photo")
            }
            onClick={() => choose(a)}
          >
            <Thumbnail asset={a} />
            {a.name}
            <small>
              {a.role === "image" ? "Uploaded image" : "Pose photo"}
            </small>
          </button>
        ))}
      </div>
    </section>
  );
}
