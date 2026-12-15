import { redactText } from "@zion/security";

export type AIErrorCode =
  | "PROVIDER_AUTH"
  | "PROVIDER_RATE_LIMITED"
  | "PROVIDER_UNAVAILABLE"
  | "PROVIDER_TIMEOUT"
  | "PROVIDER_BAD_REQUEST"
  | "MODEL_UNAVAILABLE"
  | "CANCELLED";

const MESSAGES: Record<AIErrorCode, string> = {
  PROVIDER_AUTH: "The AI provider rejected the API key. An admin needs to update it.",
  PROVIDER_RATE_LIMITED: "The AI provider is rate limiting requests. Try again shortly.",
  PROVIDER_UNAVAILABLE: "The AI provider is unavailable right now. Try again shortly.",
  PROVIDER_TIMEOUT: "The AI provider did not respond in time.",
  PROVIDER_BAD_REQUEST: "The AI provider rejected the request.",
  MODEL_UNAVAILABLE: "This model is not available with the configured API key.",
  CANCELLED: "The request was cancelled.",
};

/** A controlled provider failure: stable code, safe message, redacted provider detail. */
export class AIProviderError extends Error {
  override name = "AIProviderError";
  readonly code: AIErrorCode;
  readonly retryable: boolean;
  readonly detail: string | undefined;

  constructor(code: AIErrorCode, detail?: string) {
    super(MESSAGES[code]);
    this.code = code;
    this.retryable = code === "PROVIDER_RATE_LIMITED" || code === "PROVIDER_UNAVAILABLE";
    this.detail = detail ? redactText(detail).slice(0, 300) : undefined;
  }
}

interface StainlessErrors {
  APIUserAbortError: abstract new (...args: never[]) => Error;
  APIConnectionTimeoutError: abstract new (...args: never[]) => Error;
  APIConnectionError: abstract new (...args: never[]) => Error;
  APIError: abstract new (...args: never[]) => Error;
}

/** Maps an SDK error (both SDKs share the same error classes by name) to an AIProviderError. */
export function mapSdkError(error: unknown, sdk: StainlessErrors): AIProviderError {
  if (error instanceof AIProviderError) return error;
  if (error instanceof sdk.APIUserAbortError) return new AIProviderError("CANCELLED");
  if (error instanceof sdk.APIConnectionTimeoutError)
    return new AIProviderError("PROVIDER_TIMEOUT");
  if (error instanceof sdk.APIConnectionError) return new AIProviderError("PROVIDER_UNAVAILABLE");
  if (error instanceof sdk.APIError) {
    const status = (error as Error & { status?: number }).status ?? 0;
    const detail = error.message;
    if (status === 401 || status === 403) return new AIProviderError("PROVIDER_AUTH", detail);
    if (status === 404) return new AIProviderError("MODEL_UNAVAILABLE", detail);
    if (status === 429) return new AIProviderError("PROVIDER_RATE_LIMITED", detail);
    if (status === 400 || status === 413 || status === 422)
      return new AIProviderError("PROVIDER_BAD_REQUEST", detail);
    return new AIProviderError("PROVIDER_UNAVAILABLE", detail);
  }
  if (error instanceof Error && error.name === "AbortError")
    return new AIProviderError("CANCELLED");
  return new AIProviderError(
    "PROVIDER_UNAVAILABLE",
    error instanceof Error ? error.message : undefined,
  );
}
