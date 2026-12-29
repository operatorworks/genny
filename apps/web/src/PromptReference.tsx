import { useState } from "react";
import type { Asset, SavedPrompt } from "@genny/contracts";
import { api } from "./api.js";

export function PromptReference({
  asset,
  saved,
}: {
  asset: Asset;
  saved: (item: SavedPrompt) => Promise<void>;
}) {
  const [text, setText] = useState<string>();
  const [name, setName] = useState(asset.name);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function run() {
    if (busy) return;
    setError("");
    setBusy(true);
    try {
      if (text === undefined) {
        const result = await api<{ text: string }>(
          "assets/" + asset.id + "/describe",
          {},
        );
        setText(result.text);
      } else {
        const prompt = await api<SavedPrompt>("prompts", { name, text });
        setText(undefined);
        await saved(prompt);
      }
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="extract">
      <strong>{asset.name}</strong>
      {text !== undefined && (
        <>
          <label>
            Prompt name
            <input
              value={name}
              maxLength={120}
              onChange={(e) => setName(e.target.value)}
            />
          </label>
          <label>
            Generated prompt
            <textarea
              rows={9}
              value={text}
              maxLength={2048}
              onChange={(e) => setText(e.target.value)}
            />
          </label>
        </>
      )}
      <button
        className="primary"
        disabled={
          busy || (text !== undefined && (!text.trim() || !name.trim()))
        }
        onClick={run}
      >
        {text === undefined
          ? busy
            ? "Reading image…"
            : "Create prompt"
          : busy
            ? "Saving…"
            : "Save to prompts"}
      </button>
      {error && <p role="alert">{error}</p>}
    </div>
  );
}
