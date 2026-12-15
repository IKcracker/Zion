import { SignJWT } from "jose";
import { describe, expect, it } from "vitest";
import { can, createTokenVerifier, TokenError } from "./index";

describe("permissions", () => {
  it("follows the blueprint matrix", () => {
    expect(can("owner", "billing.manage")).toBe(true);
    expect(can("admin", "billing.manage")).toBe(false);
    expect(can("manager", "clients.create")).toBe(true);
    expect(can("developer", "clients.create")).toBe(false);
    expect(can("developer", "projects.manage")).toBe(false);
    expect(can("developer", "projects.manage", { assigned: true })).toBe(true);
    expect(can("viewer", "ai.chat")).toBe(false);
    expect(can("support", "actions.approve")).toBe(false);
    expect(can(null, "ai.chat")).toBe(false);
  });
});

describe("createTokenVerifier", () => {
  const secret = "test-secret-at-least-32-characters-long!!";
  const verify = createTokenVerifier({ jwtSecret: secret });
  const sign = (claims: Record<string, unknown>, key = secret, exp = "5m") =>
    new SignJWT(claims)
      .setProtectedHeader({ alg: "HS256" })
      .setAudience("authenticated")
      .setExpirationTime(exp)
      .sign(new TextEncoder().encode(key));
  const sub = "8f14e45f-ceea-4672-9b1a-3c2f2f1a7d10";

  it("accepts a valid token", async () => {
    await expect(verify(await sign({ sub, email: "A@Example.com" }))).resolves.toEqual({
      userId: sub,
      email: "a@example.com",
    });
  });

  it("rejects wrong signature, expiry and missing subject", async () => {
    await expect(verify(await sign({ sub }, "x".repeat(40)))).rejects.toBeInstanceOf(TokenError);
    await expect(verify(await sign({ sub }, secret, "-1m"))).rejects.toBeInstanceOf(TokenError);
    await expect(verify(await sign({ sub: "not-a-uuid" }))).rejects.toBeInstanceOf(TokenError);
    await expect(verify("garbage")).rejects.toBeInstanceOf(TokenError);
  });
});
