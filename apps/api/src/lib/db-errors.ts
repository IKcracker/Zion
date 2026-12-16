import { HttpError } from "@zion/http";

/**
 * Postgres error → API error. RLS rejections and trigger guards surface as 42501, constraint
 * violations as 23xxx. Messages are fixed strings: database detail never reaches the client.
 */
export function mapDatabaseError(error: unknown): HttpError | undefined {
  const code = (error as { code?: unknown })?.code;
  if (typeof code !== "string" || !/^[0-9A-Z]{5}$/.test(code)) return undefined;
  const message = error instanceof Error ? error.message : "";
  switch (code) {
    case "42501":
      return new HttpError(
        403,
        "FORBIDDEN",
        safeMessage(message, "You do not have permission to perform this action."),
      );
    case "23505":
      return new HttpError(
        409,
        "CONFLICT",
        safeMessage(message, "A record with these details already exists."),
      );
    case "23503":
      return new HttpError(
        400,
        "BAD_REQUEST",
        "A referenced record does not exist or is not accessible.",
      );
    case "23514":
    case "23502":
    case "22P02":
    case "22007":
    case "22008":
      return new HttpError(
        400,
        "BAD_REQUEST",
        safeMessage(message, "The request contains invalid values."),
      );
    case "P0002":
      return new HttpError(404, "NOT_FOUND", safeMessage(message, "Resource not found."));
    // Plan limits and inactive subscriptions (D-061); the trigger messages are written for users.
    case "ZB402":
      return new HttpError(
        402,
        "PLAN_LIMIT",
        message.slice(0, 300) || "Your plan does not allow this.",
      );
    case "28000":
      return new HttpError(401, "UNAUTHENTICATED", "Authentication required.");
    default:
      return undefined;
  }
}

/**
 * Messages raised deliberately by our own functions/triggers are written for users; anything that
 * looks like Postgres internals (constraint names, row data) is replaced with a generic message.
 */
const OWN_MESSAGES = [
  "only an owner can change ownership",
  "an organisation must keep at least one owner",
  "only owners and admins can change environment protection",
  "environment kind cannot be changed",
  "invitation is invalid or has expired",
  "invitation was sent to a different email address",
  "already a member of this organisation",
];

function safeMessage(message: string, fallback: string): string {
  const own = OWN_MESSAGES.find((m) => message.startsWith(m));
  return own ? own.charAt(0).toUpperCase() + own.slice(1) + "." : fallback;
}
