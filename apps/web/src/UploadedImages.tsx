import { useEffect, useState, useLayoutEffect, useRef } from "react";
import {
  Asset,
  ImageAsset,
  ImageTags,
  name,
  normalizeSearch,
  type ImageUse,
} from "@genny/contracts";
import { api, ApiError } from "./api.js";

type Purpose = ImageUse["role"];
export type ImageActions = {
  availability: "loading" | "failed" | "ready";
  uncertain: boolean;
  warn: (value: boolean) => void;
  remember: (asset: Asset) => void;
  prepare: (role: Purpose) => boolean;
  pose: (asset: Asset) => void;
};
type Metadata = { name: string; tags: string[] };
function ImageForm(
  props:
    | {
        image: ImageAsset;
        save: (data: Metadata) => Promise<boolean>;
        cancel: () => void;
      }
    | {
        image?: never;
        save: (data: Metadata, file: File) => Promise<boolean>;
        cancel?: never;
      },
) {
  const { image, cancel } = props;
  const [tags, setTags] = useState(image?.tags ?? []),
    [pending, setPending] = useState(""),
    [error, report] = useState("");
  const [file, select] = useState<File>(),
    [preview, show] = useState("");
  useEffect(() => {
    if (!file) {
      show("");
      return;
    }
    const url = URL.createObjectURL(file);
    show(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);
  function commit() {
    const result = ImageTags.safeParse([
      ...tags,
      ...pending.split(",").filter((t) => t.trim()),
    ]);
    if (!result.success) {
      report("Use up to 20 tags, 1–40 characters each, without commas.");
      return;
    }
    report("");
    setTags(result.data);
    setPending("");
    return result.data;
  }
  return (
    <form
      aria-label={image ? "Edit image" : "Upload image"}
      onSubmit={async (e) => {
        e.preventDefault();
        const form = e.currentTarget;
        const label = name.safeParse(new FormData(form).get("name"));
        if (!label.success) {
          report("Enter a label of 1–120 characters.");
          return;
        }
        const values = commit();
        if (!values) return;
        const data = { name: label.data, tags: values };
        if (props.image) {
          await props.save(data);
          return;
        }
        if (file && (await props.save(data, file))) {
          form.reset();
          setTags([]);
          select(undefined);
        }
      }}
    >
      {!image && (
        <label>
          Photo
          <input
            type="file"
            accept="image/jpeg,image/png,image/webp"
            required
            onChange={(e) => select(e.target.files?.[0])}
          />
        </label>
      )}
      {preview && <img src={preview} alt="Upload preview" />}
      <label>
        Label
        <input
          name="name"
          required
          defaultValue={image?.name}
          maxLength={120}
        />
      </label>
      <label>
        Tags
        <input
          value={pending}
          onChange={(e) => setPending(e.target.value)}
          onKeyDown={(e) => {
            if (
              !e.nativeEvent.isComposing &&
              (e.key === "Enter" || e.key === ",")
            ) {
              e.preventDefault();
              commit();
            }
          }}
        />
      </label>
      <small>
        Enter or comma adds a tag. Up to 20 tags, 40 characters each.
      </small>
      <div className="row">
        {tags.map((tag) => (
          <button
            key={tag}
            type="button"
            aria-label={"Remove " + tag}
            onClick={() => setTags(tags.filter((t) => t !== tag))}
          >
            {tag} ×
          </button>
        ))}
      </div>
      {error && <p role="alert">{error}</p>}
      <div className="row">
        <button className="primary">
          {image ? "Save changes" : "Save image"}
        </button>
        {cancel && (
          <button type="button" onClick={cancel}>
            Cancel
          </button>
        )}
      </div>
    </form>
  );
}

export function UploadedImages({
  assets,
  dirty,
  refresh,
  actions,
  launch,
  run,
  editing,
  edit,
}: {
  assets: Asset[];
  dirty: (value: boolean) => void;
  refresh: () => Promise<void>;
  actions: ImageActions;
  launch: (asset: Asset, label: string) => void;
  run: (action: () => Promise<void>) => Promise<boolean>;
  editing?: ImageAsset;
  edit: (image?: ImageAsset) => void;
}) {
  const [query, search] = useState(""),
    [filters, filter] = useState<string[]>([]);
  const { uncertain, warn } = actions;
  const mounted = useRef(false);
  useLayoutEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const [uploading, toggle] = useState(false);
  const images = assets.filter(
    (a): a is ImageAsset => a.role === "image" && !a.archived,
  );
  const tags = [...new Set(images.flatMap((a) => a.tags))].sort();
  const selected = filters.filter((t) => tags.includes(t));
  useEffect(() => {
    if (selected.length !== filters.length) filter(selected);
  }, [assets, filters]);
  const matches = images.filter((a) => matchesPhoto(a, query, selected));
  function clear() {
    search("");
    filter([]);
  }
  function chip(tag: string) {
    const active = selected.includes(tag);
    return (
      <button
        key={tag}
        aria-pressed={active}
        onClick={() =>
          filter(
            active ? selected.filter((t) => t !== tag) : [...selected, tag],
          )
        }
      >
        {tag}
      </button>
    );
  }
  async function complete(mutate: () => Promise<ImageAsset>) {
    let saved = false;
    await run(async () => {
      const result = await mutate();
      saved = true;
      actions.remember(result);
      edit();
      try {
        await refresh();
      } catch {
        throw Error("Image saved. Library refresh failed.");
      }
    });
    return saved;
  }
  function change(image: ImageAsset, data: Metadata | { archived: true }) {
    return complete(async () =>
      ImageAsset.parse(
        await api("assets/" + image.id, data, undefined, "PATCH"),
      ),
    );
  }
  async function upload(data: Metadata, file: File) {
    if (
      uncertain &&
      !confirm(
        "The previous upload may have succeeded. Upload a possible duplicate?",
      )
    )
      return false;
    return complete(async () => {
      const form = new FormData();
      form.set("role", "image");
      form.set("name", data.name);
      form.set("tags", JSON.stringify(data.tags));
      form.set("file", file);
      let result: ImageAsset;
      try {
        result = ImageAsset.parse(await api("assets", form));
      } catch (e) {
        if (!(e instanceof ApiError && e.status < 500)) {
          warn(true);
          clear();
          void refresh().catch(() => {});
        }
        throw e;
      }
      dirty(false);
      warn(false);
      clear();
      return result;
    });
  }
  function use(image: ImageAsset, role: Purpose) {
    if (!actions.prepare(role)) return;
    if (role === "pose") return actions.pose(image);
    void run(async () => {
      const path = "assets/" + image.id + "/use";
      let result;
      try {
        result = await api(path, { role });
      } catch (e) {
        if (!(
          e instanceof ApiError &&
          e.status === 409 &&
          e.code === "restore"
        ))
          throw e;
        if (!mounted.current || !confirm(e.message)) return;
        result = await api(path, { role, restore: true });
      }
      const asset = Asset.parse(result);
      if (asset.role !== role || asset.archived)
        throw Error("Reference unavailable. Refresh the library.");
      actions.remember(asset);
      void refresh().catch(() => {});
      if (mounted.current) launch(asset, image.name);
    });
  }
  return (
    <section className="uploads">
      <div className="image-tools">
        <label>
          Search images
          <input
            type="search"
            value={query}
            onChange={(e) => search(e.target.value)}
            placeholder="Label or tags"
          />
        </label>
        <button
          className="primary"
          aria-expanded={uploading}
          onClick={() => toggle(!uploading)}
        >
          + Upload image
        </button>
        <button onClick={() => void run(refresh)}>Refresh images</button>
      </div>{" "}
      <fieldset
        hidden={!uploading}
        disabled={!!editing}
        onChange={() => dirty(true)}
      >
        <ImageForm save={upload} />
      </fieldset>
      {uncertain && (
        <p role="alert">
          Upload unconfirmed. Refresh and inspect the thumbnails before trying
          again.
        </p>
      )}
      <div className="row image-filters">
        {" "}
        <div className="row" aria-label="Filter by tags">
          {tags.map(chip)}
        </div>
        <div className="row">
          <span role="status">
            {matches.length} {matches.length === 1 ? "image" : "images"}
          </span>
          {(query || selected.length > 0) && (
            <button onClick={clear}>Clear filters</button>
          )}
        </div>
      </div>{" "}
      {actions.availability !== "ready" && (
        <p role="status">
          {actions.availability === "failed"
            ? "Library refresh failed. Results may be incomplete."
            : "Loading images…"}
        </p>
      )}
      {actions.availability === "ready" && !matches.length && (
        <p>
          {images.length
            ? "No matching images."
            : "Upload a photo to get started."}
        </p>
      )}
      <div className="results">
        {(editing
          ? [editing, ...matches.filter((a) => a.id !== editing.id)]
          : matches
        ).map((a) => (
          <article key={a.id}>
            <Thumbnail asset={a} />
            {editing?.id === a.id ? (
              <ImageForm
                image={a}
                save={(data) => change(a, data)}
                cancel={() => edit()}
              />
            ) : (
              <>
                <strong>{a.name}</strong>
                <div className="row">{a.tags.map(chip)}</div>
                <fieldset disabled={!!editing} className="row">
                  <button onClick={() => use(a, "pose")}>Extract pose</button>
                  <button onClick={() => use(a, "prompt-reference")}>
                    Describe
                  </button>
                  <button onClick={() => use(a, "character")}>
                    Create character
                  </button>
                  <button onClick={() => edit(a)}>Edit image</button>
                  <button onClick={() => void change(a, { archived: true })}>
                    Archive
                  </button>
                </fieldset>
              </>
            )}
          </article>
        ))}
      </div>
    </section>
  );
}

export function matchesPhoto(asset: Asset, query: string, selected: string[]) {
  const tags = asset.role === "image" ? asset.tags : [];
  return (
    selected.every((tag) => tags.includes(tag)) &&
    normalizeSearch(query)
      .split(" ")
      .every(
        (word) =>
          normalizeSearch(asset.name).includes(word) ||
          tags.some((t) => t.includes(word)),
      )
  );
}
export function Thumbnail({ asset }: { asset: Asset }) {
  return <img loading="lazy" src={asset.imageUrl} alt={asset.name} />;
}
