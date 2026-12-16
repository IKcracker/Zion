import { describe, expect, it } from "vitest";
import {
  baseServerEnvSchema,
  csvSchema,
  EnvValidationError,
  optionalUrl,
  parseEnv,
  portSchema,
  z,
} from "./index";

describe("parseEnv", () => {
  const schema = baseServerEnvSchema.extend({
    PORT: portSchema(4000),
    ORIGINS: csvSchema("http://localhost:3000"),
    DATABASE_URL: optionalUrl,
  });

  it("applies defaults and coerces values", () => {
    const env = parseEnv(schema, { PORT: "4100", DATABASE_URL: "" });
    expect(env).toEqual({
      NODE_ENV: "development",
      LOG_LEVEL: "info",
      TRUST_PROXY_HOPS: 0,
      PORT: 4100,
      ORIGINS: ["http://localhost:3000"],
      DATABASE_URL: undefined,
    });
  });

  it("fails fast without echoing secret values", () => {
    const secret = "postgres://user:super-secret@host:notaport/db?x";
    const strict = z.object({ PORT: portSchema(1), SECRET_URL: z.url().startsWith("https://") });
    try {
      parseEnv(strict, { PORT: "99999", SECRET_URL: secret });
      expect.unreachable();
    } catch (error) {
      expect(error).toBeInstanceOf(EnvValidationError);
      expect((error as Error).message).toContain("PORT");
      expect((error as Error).message).not.toContain("super-secret");
    }
  });
});
