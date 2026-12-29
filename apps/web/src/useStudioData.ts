import { useCallback, useEffect, useRef, useState } from "react";
import {
  Batch,
  QualifiedProfile,
  StudioEvent,
  type Asset,
  type SavedPrompt,
} from "@genny/contracts";
import { all, api, merge, prefix } from "./api.js";
import type { Library } from "./ReferenceLibrary.js";

export function useStudioData() {
  const [items, setItems] = useState<Batch[]>([]);
  const [library, setLibrary] = useState<Library>({ assets: [], prompts: [] });
  const [profiles, setProfiles] = useState<QualifiedProfile[]>([]);
  const [streamDown, streamError] = useState(false);
  const [historyDown, historyError] = useState(false);
  const [metadataDown, metadataError] = useState(false);
  const [libraryDown, libraryError] = useState(false);
  const generation = useRef(0);
  const refresh = useCallback(async () => {
    const version = ++generation.current;
    try {
      const [assets, prompts] = await Promise.all([
        all<Asset>("assets"),
        all<SavedPrompt>("prompts"),
      ]);
      if (version === generation.current) {
        setLibrary({ assets, prompts });
        libraryError(false);
      }
    } catch (e) {
      if (version === generation.current) libraryError(true);
      throw e;
    }
  }, []);
  const active = items.some((b) => b.status === "active");
  const poll = useRef(false);
  poll.current = active || historyDown || streamDown;
  const retryMetadata = useRef(false);
  retryMetadata.current = metadataDown || libraryDown;
  useEffect(() => {
    let closed = false,
      fetching = false,
      repeat = false,
      stream: EventSource;
    let reconnect: ReturnType<typeof setTimeout>;
    async function sync() {
      if (fetching) {
        repeat = true;
        return;
      }
      fetching = true;
      try {
        const batches = (await all<Batch>("batches")).map((b) =>
          Batch.parse(b),
        );
        setItems((old) => merge(old, batches));
        historyError(false);
      } catch {
        historyError(true);
      } finally {
        fetching = false;
        if (repeat && !closed) {
          repeat = false;
          void sync();
        }
      }
    }
    function metadata() {
      void refresh().catch(() => {});
      void api<QualifiedProfile[]>("profiles")
        .then((rows) => {
          setProfiles(QualifiedProfile.array().parse(rows));
          metadataError(false);
        })
        .catch(() => metadataError(true));
    }
    function connect() {
      stream = new EventSource(prefix + "events");
      stream.addEventListener("ready", () => {
        streamError(false);
        void sync();
        metadata();
      });
      stream.onmessage = async (event) => {
        try {
          const { batchId, revision } = StudioEvent.parse(
            JSON.parse(event.data),
          );
          const item = Batch.parse(await api("batches/" + batchId));
          if (item.revision < revision) return void sync();
          setItems((old) => merge(old, [item]));
        } catch {
          void sync();
        }
      };
      stream.onerror = () => {
        streamError(true);
        if (!closed && stream.readyState === EventSource.CLOSED)
          reconnect = setTimeout(connect, 3000);
      };
    }
    connect();
    metadata();
    void sync();
    const reconcile = setInterval(() => {
      if (poll.current && !fetching) void sync();
      if (retryMetadata.current) metadata();
    }, 10000);
    const reload = setInterval(metadata, 60000);
    return () => {
      closed = true;
      clearTimeout(reconnect);
      clearInterval(reconcile);
      clearInterval(reload);
      stream.close();
    };
  }, [refresh]);
  return {
    items,
    setItems,
    library,
    profiles,
    refresh,
    offline: streamDown || historyDown,
    metadataDown,
    libraryDown,
  };
}
