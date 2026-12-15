import type { ErrorCode } from "@zion/types";

/** Throw from any handler to produce a typed error envelope. Message must be user-safe. */
export class HttpError extends Error {
  override name = "HttpError";
  readonly statusCode: number;
  readonly code: ErrorCode;
  readonly retryable: boolean;
  readonly details?: unknown;

  constructor(
    statusCode: number,
    code: ErrorCode,
    message: string,
    options: { retryable?: boolean; details?: unknown } = {},
  ) {
    super(message);
    this.statusCode = statusCode;
    this.code = code;
    this.retryable = options.retryable ?? false;
    this.details = options.details;
  }
}

export const notFound = (message = "Resource not found.") =>
  new HttpError(404, "NOT_FOUND", message);
export const forbidden = (message = "You do not have access to this resource.") =>
  new HttpError(403, "FORBIDDEN", message);
export const unauthenticated = (message = "Authentication required.") =>
  new HttpError(401, "UNAUTHENTICATED", message);
