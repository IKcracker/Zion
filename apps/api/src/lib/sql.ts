import type { Queryable } from "@zion/database";

const toCamel = (key: string) => key.replace(/_([a-z])/g, (_, c: string) => c.toUpperCase());
const toSnake = (key: string) => key.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`);

/** snake_case row → camelCase object. */
export function camel<T = Record<string, unknown>>(row: Record<string, unknown>): T {
  return Object.fromEntries(Object.entries(row).map(([k, v]) => [toCamel(k), v])) as T;
}

export async function many<T = Record<string, unknown>>(
  tx: Queryable,
  text: string,
  params: unknown[] = [],
): Promise<T[]> {
  const { rows } = await tx.query<Record<string, unknown>>(text, params);
  return rows.map((row) => camel<T>(row));
}

export async function one<T = Record<string, unknown>>(
  tx: Queryable,
  text: string,
  params: unknown[] = [],
): Promise<T | undefined> {
  return (await many<T>(tx, text, params))[0];
}

/**
 * Builds `set col = $n, …` from validated camelCase input. Only keys present in `input` are set,
 * and only columns in `allowed` can ever be written.
 */
export function updateSet(
  input: Record<string, unknown>,
  allowed: readonly string[],
  firstParam = 1,
): { clause: string; values: unknown[] } {
  const entries = Object.entries(input).filter(
    ([key, value]) => value !== undefined && allowed.includes(key),
  );
  return {
    clause: entries.map(([key], i) => `${toSnake(key)} = $${firstParam + i}`).join(", "),
    values: entries.map(([, value]) => value),
  };
}

/** Keeps archived_at in step with a status change (computed from the new status, not the old row). */
export function archiveClause(status: string | undefined): string {
  if (status === undefined) return "";
  return status === "archived"
    ? ", archived_at = coalesce(archived_at, now())"
    : ", archived_at = null";
}
