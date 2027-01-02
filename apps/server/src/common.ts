import { createHash } from "node:crypto";
export class Problem extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
  ) {
    super(message);
  }
}
export const keyConflict = () =>
  new Problem(409, "key_conflict", "This key was already used.");
export function digest(value: unknown) {
  const data = Buffer.isBuffer(value)
    ? value
    : JSON.stringify(value, (_, v) =>
        v && typeof v === "object" && !Array.isArray(v)
          ? Object.fromEntries(
              Object.keys(v)
                .sort()
                .map((k) => [k, v[k]]),
            )
          : v,
      );
  return createHash("sha256").update(data).digest("hex");
}

export function requireActive(item: { archived: boolean }) {
  if (item.archived)
    throw new Problem(
      409,
      "archived",
      "Restore or remove the archived selection.",
    );
}
