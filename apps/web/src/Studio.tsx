import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  base,
  type Batch,
  type QualifiedProfile,
  type Asset,
  type SavedPrompt,
  type StudioEvent,
} from "@genny/contracts";
import { Composer, type Editing } from "./Composer.js";
import { History } from "./History.js";
import { BatchGrid } from "./BatchGrid.js";
import { ReferenceLibrary, type Library } from "./ReferenceLibrary.js";
import { all, api, merge, prefix } from "./api.js";
import "./studio.css";

function empty(): Editing {
  return {
    kind: "grid",
    instruction: "",
    draft: {
      model: base,
      freeText: "",
      savedPromptIds: [],
      character: [],
      pose: [],
      scene: [],
    },
  };
}
function Studio() {
  const [items, setItems] = useState<Batch[]>([]),
    [selected, select] = useState("");
  const [library, setLibrary] = useState<Library>({ assets: [], prompts: [] });
  const [profiles, setProfiles] = useState<QualifiedProfile[]>([]);
  const [modal, open] = useState<string>();
  const [edit, update] = useState(empty);
  const [offline, setOffline] = useState(false);
  const current = items.find((b) => b.id === selected) ?? items[0];
  async function refresh() {
    const [assets, prompts] = await Promise.all([
      all<Asset>("assets"),
      all<SavedPrompt>("prompts"),
    ]);
    setLibrary({ assets, prompts });
  }
  useEffect(() => {
    const stream = new EventSource(prefix + "events");
    async function sync() {
      try {
        const batches = await all<Batch>("batches");
        setItems((old) => merge(old, batches));
        setOffline(false);
      } catch {
        setOffline(true);
      }
    }
    function metadata() {
      void refresh().catch(() => setOffline(true));
      void api<QualifiedProfile[]>("profiles")
        .then(setProfiles)
        .catch(() => setProfiles([]));
    }
    metadata();
    void sync();
    stream.addEventListener("ready", () => {
      void sync();
      metadata();
    });
    stream.onmessage = async (event) => {
      const { batchId, revision }: StudioEvent = JSON.parse(event.data);
      try {
        const item = await api<Batch>("batches/" + batchId);
        if (item.revision < revision) return void sync();
        setItems((old) => merge(old, [item]));
      } catch {
        void sync();
      }
    };
    stream.onerror = () => setOffline(true);
    const poll = setInterval(sync, 10000),
      reload = setInterval(metadata, 60000);
    return () => {
      clearInterval(poll);
      clearInterval(reload);
      stream.close();
    };
  }, []);
  function done(b: Batch) {
    setItems((old) => merge(old, [b]));
    select(b.id);
  }
  function branch(kind: "reroll" | "vary" | "refine", parent?: string) {
    if (!current) return;
    update({
      kind,
      parent: kind === "reroll" ? current.parentOutputId : parent,
      source: current.id,
      draft: { ...current.snapshot.draft, directives: undefined },
      instruction: "",
    });
    document.querySelector("aside button")?.scrollIntoView({ block: "center" });
    document
      .querySelector<HTMLButtonElement>("aside button")
      ?.focus({ preventScroll: true });
  }
  return (
    <>
      <nav>
        <div>
          <b>✳</b> Genny <span>Image studio</span>
        </div>
        <button onClick={() => open("")}>Library</button>
      </nav>
      {offline && <p role="alert">Connection interrupted. Reconnecting…</p>}
      <main>
        <Composer
          edit={edit}
          update={update}
          library={library}
          profiles={profiles}
          open={() => open("")}
          done={done}
          reset={() => update(empty())}
        />
        <section className="workspace">
          <header>
            <h1>{current ? current.kind : "Your canvas"}</h1>
            {current ? (
              <button onClick={() => branch("reroll")}>↻ Reroll 4</button>
            ) : (
              <small>2 × 2</small>
            )}
          </header>
          {current ? (
            <details>
              <summary>{current.status} · Inspect inputs</summary>
              <p>{current.snapshot.text}</p>
              {current.snapshot.inputs.map(({ asset }, i) => (
                <div className="chip" key={i}>
                  <img alt="" src={asset.imageUrl} />
                  {i + 1} · {asset.role} / {asset.name}
                </div>
              ))}
              {current.slots.map((s) => (
                <p key={s.index}>{s.attempts[0].effectivePrompt}</p>
              ))}
            </details>
          ) : (
            <p>Four previews will appear here as they finish.</p>
          )}
          <BatchGrid
            batch={current}
            branch={(id, k) => branch(k, id)}
            save={open}
            done={done}
          />
        </section>
        <History items={items} select={select} current={current} />
      </main>
      {modal !== undefined && (
        <ReferenceLibrary
          library={library}
          output={modal}
          refresh={refresh}
          close={() => open(undefined)}
          add={(entry) => {
            const key = "role" in entry ? entry.role : "savedPromptIds";
            if (key === "output" || edit.kind === "reroll") return;
            update({
              ...edit,
              draft: { ...edit.draft, [key]: [...edit.draft[key], entry.id] },
            });
          }}
        />
      )}
    </>
  );
}
createRoot(document.getElementById("root")!).render(<Studio />);
