import { useCallback, useEffect, useRef, useState } from "react";
import {
  Batch,
  QualifiedProfile,
  StudioEvent,
  type Asset,
  type CharacterProfile,
  JobSummary,
  type SavedPrompt,
} from "@genny/contracts";
import { all, api, merge, prefix } from "./api.js";
import type { Library } from "./ReferenceLibrary.js";

export function useStudioData() {
  const [items, setItems] = useState<Batch[]>([]);
  const [library, setLibrary] = useState<Library>({
    assets: [],
    prompts: [],
    presets: [],
  });
  const [profiles, setProfiles] = useState<QualifiedProfile[]>([]);
  const [streamDown, streamError] = useState(false);
  const [historyDown, historyError] = useState(false);
  const [metadataDown, metadataError] = useState(false);
  const [libraryDown, libraryError] = useState(false);
  const [jobs, setJobs] = useState({
    active: [] as JobSummary[],
    review: [] as JobSummary[],
    recent: [] as JobSummary[],
  });
  const [jobsDown, jobsError] = useState(false);
  const reloadJobs = useRef<() => void>(() => {});
  const generation = useRef(0);
  const refresh = useCallback(async () => {
    const version = ++generation.current;
    try {
      const [assets, prompts, presets] = await Promise.all([
        all<Asset>("assets"),
        all<SavedPrompt>("prompts"),
        all<CharacterProfile>("character-profiles"),
      ]);
      if (version === generation.current) {
        setLibrary({ assets, prompts, presets });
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
    let loading = false,
      again = false;
    async function jobsSync() {
      if (loading) {
        again = true;
        return;
      }
      loading = true;
      const list = async (view: string) =>
        JobSummary.array().parse(await all("jobs?view=" + view));
      try {
        const [active, review, recent] = await Promise.all([
          list("active"),
          list("review"),
          list("recent"),
        ]);
        if (!closed && !again) {
          setJobs({ active, review, recent });
          jobsError(false);
        }
      } catch {
        if (!closed) jobsError(true);
      } finally {
        loading = false;
        if (again && !closed) {
          again = false;
          void jobsSync();
        }
      }
    }
    reloadJobs.current = jobsSync;
    function connect() {
      stream = new EventSource(prefix + "events");
      stream.addEventListener("ready", () => {
        streamError(false);
        void jobsSync();
        void sync();
        metadata();
      });
      stream.onmessage = async (event) => {
        try {
          const update = StudioEvent.parse(JSON.parse(event.data));
          void jobsSync();
          if ("taskId" in update) return;
          const { batchId, revision } = update;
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
    function foreground() {
      void jobsSync();
      void sync();
    }
    window.addEventListener("focus", foreground);
    document.addEventListener("visibilitychange", foreground);
    connect();
    void jobsSync();
    metadata();
    void sync();
    const reconcile = setInterval(() => {
      if (!loading) void jobsSync();
      if (poll.current && !fetching) void sync();
      if (retryMetadata.current) metadata();
    }, 10000);
    const reload = setInterval(metadata, 60000);
    return () => {
      closed = true;
      window.removeEventListener("focus", foreground);
      document.removeEventListener("visibilitychange", foreground);
      clearTimeout(reconnect);
      clearInterval(reconcile);
      clearInterval(reload);
      stream.close();
    };
  }, [refresh]);
  return {
    items,
    jobs,
    jobsDown,
    reloadJobs: () => reloadJobs.current(),
    setItems,
    library,
    profiles,
    refresh,
    offline: streamDown || historyDown,
    metadataDown,
    libraryDown,
  };
}
