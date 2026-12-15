import { Ajv2020, type ValidateFunction } from "ajv/dist/2020.js";

/**
 * Tool argument validation against the stored (reviewed) input schema, before any policy decision
 * or upstream call. Validators are cached by schema hash.
 */
const ajv = new Ajv2020({ strict: false, allErrors: false, validateFormats: false });
const cache = new Map<string, ValidateFunction>();

export class ArgumentsError extends Error {
  override name = "ArgumentsError";
  readonly code = "INVALID_ARGUMENTS";
}

export const MAX_ARGUMENT_BYTES = 64 * 1024;

export function validateArguments(
  schemaHash: string,
  inputSchema: unknown,
  args: unknown,
): Record<string, unknown> {
  if (args === undefined || args === null) args = {};
  if (typeof args !== "object" || Array.isArray(args)) {
    throw new ArgumentsError("Tool arguments must be a JSON object.");
  }
  if (Buffer.byteLength(JSON.stringify(args), "utf8") > MAX_ARGUMENT_BYTES) {
    throw new ArgumentsError("Tool arguments are too large.");
  }
  let validate = cache.get(schemaHash);
  if (!validate) {
    try {
      const schema = { ...(inputSchema as Record<string, unknown>) };
      delete schema.$schema; // draft-07 and 2020-12 tool schemas both validate under 2020-12
      validate = ajv.compile(schema);
    } catch {
      throw new ArgumentsError(
        "The tool's input schema is invalid; rediscover or reject the tool.",
      );
    }
    if (cache.size > 2000) cache.clear();
    cache.set(schemaHash, validate);
  }
  if (!validate(args)) {
    const [first] = validate.errors ?? [];
    const where = first?.instancePath || "arguments";
    throw new ArgumentsError(`Invalid ${where}: ${first?.message ?? "does not match the schema"}.`);
  }
  return args as Record<string, unknown>;
}
