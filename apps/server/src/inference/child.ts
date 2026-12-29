import { spawn } from "node:child_process";

export type ChildControl = {
  signal: AbortSignal;
  admitted: () => boolean;
  running: () => boolean;
  started: () => void;
};

type Invocation = {
  executable: string;
  args: string[];
  cwd?: string;
  env: Record<string, string>;
  input?: Buffer;
  timeoutMs: number;
  control: ChildControl;
  onLine: (line: string) => boolean;
};

type Exit = number | "busy" | "uncertain" | "failed" | "deferred";

export async function invokeChild({
  executable,
  args,
  cwd,
  env,
  input,
  timeoutMs,
  control,
  onLine,
}: Invocation): Promise<Exit> {
  if (!control.admitted() || control.signal.aborted) return "deferred";
  return new Promise<Exit>((resolve) => {
    const child = spawn(executable, args, {
      cwd,
      env,
      detached: true,
      stdio: "pipe",
    });
    let settled = false;
    let valid = true;
    let size = 0;
    let output = Buffer.alloc(0);
    let hasOutput = false;
    const timer = setTimeout(abort, timeoutMs);
    const monitor = setInterval(() => {
      try {
        if (!control.running()) abort();
      } catch {
        abort();
      }
    }, 250);

    function finish(status: Exit) {
      settled = true;
      clearInterval(monitor);
      clearTimeout(timer);
      control.signal.removeEventListener("abort", abort);
      resolve(status);
    }
    function abort() {
      if (settled) return;
      // Only signal a live launcher group. Detached descendants require
      // containment cleanup by the supervisor before another claim.
      if (child.pid && child.exitCode === null && child.signalCode === null) {
        try {
          process.kill(-child.pid, "SIGKILL");
        } catch {
          // The launcher may have exited during cancellation.
        }
      }
      child.stdin.destroy();
      child.stdout.destroy();
      child.stderr.destroy();
      finish("uncertain");
    }
    control.signal.addEventListener("abort", abort, { once: true });
    child.once("error", abort);
    child.stdout.on("error", abort);
    child.stderr.on("error", abort);
    child.stdin.on("error", () => {
      valid = false;
    });
    child.stdin.end(input);
    child.stderr.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size > 65536) valid = false;
    });
    child.stdout.on("data", (chunk: Buffer) => {
      if (settled) return;
      size += chunk.length;
      hasOutput = true;
      // Drain without retaining excess bytes. A clean exit proves framing
      // failure; hung or signalled workers still require supervisor cleanup.
      if (size > 65536) valid = false;
      if (!valid) return;
      output = Buffer.concat([output, chunk]);
      while (valid && !settled) {
        const end = output.indexOf(10);
        if (end < 0) return;
        const frame = output.subarray(0, end);
        output = output.subarray(end + 1);
        let line;
        try {
          line = new TextDecoder("utf-8", {
            fatal: true,
            ignoreBOM: true,
          }).decode(frame);
        } catch {
          valid = false;
          return;
        }
        try {
          valid = onLine(line);
        } catch {
          abort();
        }
      }
    });
    child.once("close", (code, signal) => {
      if (settled) return;
      if (signal || code === null) return abort();
      if (child.pid) {
        try {
          process.kill(-child.pid, 0);
          return abort();
        } catch (err) {
          if ((err as NodeJS.ErrnoException).code !== "ESRCH") return abort();
        }
      }
      if (code === 75 && !hasOutput && size <= 65536) return finish("busy");
      if (!valid || output.length || !hasOutput) return finish("failed");
      finish(code);
    });
  });
}
