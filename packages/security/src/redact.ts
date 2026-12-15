/**
 * Secret redaction for anything persisted or logged (execution history, audit metadata, errors).
 * Values under secret-looking keys are replaced; free text is scrubbed of bearer tokens, JWTs and
 * common provider key formats. Redaction is a safety net — credentials never enter these paths
 * by design.
 */
export const REDACTED = "[REDACTED]";

const SECRET_KEY =
  /(pass(word|phrase)?|secret|token|api[-_]?key|authori[sz]ation|cookie|credential|private[-_]?key|session|signature)/i;

const SECRET_PATTERNS: RegExp[] = [
  /\bBearer\s+[A-Za-z0-9._~+/=-]{8,}/gi,
  /\beyJ[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}\b/g,
  /\b(sk|pk|rk)[-_](live|test|proj|ant)?[-_]?[A-Za-z0-9_-]{16,}\b/g,
  /\b(ghp|gho|ghu|ghs|ghr|github_pat)_[A-Za-z0-9_]{20,}\b/g,
  /\bxox[abprs]-[A-Za-z0-9-]{10,}\b/g,
  /\bzmcp_[A-Za-z0-9._-]{20,}/g,
  /\bAKIA[0-9A-Z]{16}\b/g,
];

export function redactText(text: string): string {
  return SECRET_PATTERNS.reduce((acc, pattern) => acc.replace(pattern, REDACTED), text);
}

export function redactValue(value: unknown, depth = 0): unknown {
  if (depth > 32) return REDACTED;
  if (typeof value === "string") return redactText(value);
  if (Array.isArray(value)) return value.map((item) => redactValue(item, depth + 1));
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>).map(([key, v]) => [
        key,
        SECRET_KEY.test(key) && v !== null && v !== "" ? REDACTED : redactValue(v, depth + 1),
      ]),
    );
  }
  return value;
}

/**
 * Bounds a JSON value for storage. Oversized values are replaced by a marker carrying a prefix of
 * their serialisation, so history stays useful without unbounded rows.
 */
export function boundJson(
  value: unknown,
  maxBytes: number,
): { value: unknown; truncated: boolean } {
  const text = JSON.stringify(value ?? null);
  if (Buffer.byteLength(text, "utf8") <= maxBytes)
    return { value: value ?? null, truncated: false };
  return {
    value: { truncated: true, preview: text.slice(0, Math.max(0, maxBytes - 64)) },
    truncated: true,
  };
}
