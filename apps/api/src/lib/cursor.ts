import { HttpError } from "@zion/http";
import { idSchema } from "@zion/validators";

/** Opaque cursor for (created_at, id) keyset pagination. */
export const encodeCursor = (createdAt: Date | string, id: string) =>
  Buffer.from(`${new Date(createdAt).toISOString()}|${id}`).toString("base64url");

export function decodeCursor(cursor: string): [string, string] {
  const [createdAt, id] = Buffer.from(cursor, "base64url").toString("utf8").split("|");
  if (!createdAt || !id || Number.isNaN(Date.parse(createdAt)) || !idSchema.safeParse(id).success) {
    throw new HttpError(400, "BAD_REQUEST", "Invalid cursor.");
  }
  return [createdAt, id];
}
