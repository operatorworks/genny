import type { Batch, Page } from "@genny/contracts";
export const prefix = "/api/v1/";
export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code?: string,
  ) {
    super(message);
  }
}
export async function api<T>(
  path: string,
  body?: unknown,
  key?: string,
  method = body ? "POST" : "GET",
): Promise<T> {
  const headers = new Headers();
  if (key) headers.set("Idempotency-Key", key);
  if (body && !(body instanceof FormData))
    headers.set("Content-Type", "application/json");
  const request = {
    method,
    headers,
    body: body instanceof FormData ? body : JSON.stringify(body),
  };
  for (let attempt = 0; ; attempt++) {
    try {
      const response = await fetch(prefix + path, request);
      const data = await response.json();
      if (!response.ok)
        throw new ApiError(data.message, response.status, data.code);
      return data;
    } catch (e) {
      if (!key || attempt || e instanceof ApiError) throw e;
    }
  }
}
export async function all<T>(path: string) {
  const items: T[] = [];
  let cursor: number | undefined;
  do {
    const page: Page<T> = await api(
      path +
        (cursor ? (path.includes("?") ? "&" : "?") + "cursor=" + cursor : ""),
    );
    items.push(...page.items);
    cursor = page.cursor;
  } while (cursor);
  return items;
}
export function merge(previous: Batch[], updates: Batch[]) {
  const batches = new Map(previous.map((b) => [b.id, b]));
  for (const b of updates)
    if ((batches.get(b.id)?.revision ?? 0) < b.revision) batches.set(b.id, b);
  return [...batches.values()].sort((a, b) =>
    b.createdAt.localeCompare(a.createdAt),
  );
}
