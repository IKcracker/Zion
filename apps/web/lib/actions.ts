import "server-only";
import { refresh } from "next/cache";
import { unstable_rethrow } from "next/navigation";
import { z } from "zod";
import type { ActionState } from "./action-state";
import { ApiError } from "./api";

/** FormData → plain object; empty strings are kept so validators can clear optional fields. */
export function formObject(form: FormData, fields: readonly string[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const field of fields) {
    const value = form.get(field);
    if (typeof value === "string") out[field] = value;
  }
  return out;
}

export const checkbox = (form: FormData, field: string) => form.get(field) === "on";

/**
 * Runs a mutation and converts failures into form state. Validation is repeated by the API;
 * client-side parsing here only gives faster feedback. Redirects and other Next.js control-flow
 * errors are rethrown.
 */
export async function runAction(
  fn: () => Promise<unknown>,
  success = "Saved.",
): Promise<ActionState> {
  try {
    const result = await fn();
    refresh();
    const value =
      result && typeof result === "object" && "value" in result && typeof result.value === "string"
        ? result.value
        : undefined;
    return { ok: true, message: success, value };
  } catch (error) {
    unstable_rethrow(error);
    if (error instanceof z.ZodError) {
      return {
        error: "Check the highlighted fields.",
        fieldErrors: error.issues.map((issue) => ({
          path: issue.path.join("."),
          message: issue.message,
        })),
      };
    }
    if (error instanceof ApiError) return { error: error.message, fieldErrors: error.fieldIssues };
    throw error;
  }
}
