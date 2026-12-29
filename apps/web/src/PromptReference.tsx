import { useEffect, useCallback, useState, useRef } from "react";
import {
  promptRoles,
  type Asset,
  type PromptRole,
  type JobSummary,
} from "@genny/contracts";
import { api } from "./api.js";
import { roleName } from "./draft.js";
import type { JobLists } from "./Jobs.js";
export function PromptRoleOptions() {
  return promptRoles.map((r) => (
    <option key={r} value={r}>
      {roleName(r)}
    </option>
  ));
}
export function PromptReference({
  asset,
  initial,
  jobs,
  reload,
}: {
  asset: Asset;
  initial: PromptRole;
  jobs: JobLists;
  reload: () => void;
}) {
  const [role, select] = useState(initial),
    [error, report] = useState(""),
    [busy, set] = useState(false),
    [submitted, show] = useState("");
  const [available, ready] = useState<boolean>();
  const check = useCallback(() => {
    void api<{ available: boolean }>("vision")
      .then((v) => ready(v.available))
      .catch(() => ready(false));
  }, []);
  useEffect(() => {
    check();
  }, [check]);
  const version = useRef(0),
    keys = useRef(new Map<string, string>());
  async function run() {
    if (busy) return;
    const request = ++version.current;
    const key = keys.current.get(role) ?? crypto.randomUUID();
    keys.current.set(role, key);
    set(true);
    report("");
    try {
      const task = await api<JobSummary>(
        "assets/" + asset.id + "/describe",
        { role },
        key,
      );
      keys.current.delete(role);
      reload();
      if (request === version.current) show(task.id);
    } catch (e) {
      if (request === version.current) report((e as Error).message);
    } finally {
      if (request === version.current) set(false);
    }
  }
  const links = [...jobs.active, ...jobs.review].filter(
    (j) => j.kind === "describe" && j.assetId === asset.id,
  );
  return (
    <div className="extract">
      <strong>{asset.name}</strong>
      <label>
        Describe as
        <select
          value={role}
          onChange={(e) => {
            version.current++;
            set(false);
            report("");
            show("");
            select(e.target.value as PromptRole);
          }}
        >
          <PromptRoleOptions />
        </select>
      </label>
      {available === false && (
        <p role="alert">
          Vision unavailable. <button onClick={check}>Check again</button>
        </p>
      )}
      <button disabled={busy || !available} className="primary" onClick={run}>
        {busy ? "Submitting…" : "Create prompt"}
      </button>
      {error && <p role="alert">{error}</p>}
      {links.map(
        (j) =>
          j.kind === "describe" && (
            <a key={j.id} href={"#/jobs?task=" + j.id}>
              {roleName(j.target)} ·{" "}
              {j.review === "pending" ? "Review" : "Queued"} in Jobs
            </a>
          ),
      )}
      {submitted && !links.some((j) => j.id === submitted) && (
        <a href={"#/jobs?task=" + submitted}>View in Jobs</a>
      )}
    </div>
  );
}
