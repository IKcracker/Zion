import { createRemoteJWKSet, decodeProtectedHeader, jwtVerify, type JWTPayload } from "jose";

export interface VerifiedUser {
  userId: string;
  email?: string;
}

export class TokenError extends Error {
  override name = "TokenError";
}

export interface TokenVerifierOptions {
  /** Supabase project URL. Enables asymmetric (JWKS) verification and the issuer check. */
  supabaseUrl?: string;
  /** Legacy shared JWT secret (HS256), e.g. local Supabase. */
  jwtSecret?: string;
  audience?: string;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type TokenVerifier = (token: string) => Promise<VerifiedUser>;

/**
 * Verifies Supabase access tokens: signature, expiry, audience and (when known) issuer.
 * Asymmetric tokens are checked against the project's JWKS; HS256 against the shared secret.
 */
export function createTokenVerifier(options: TokenVerifierOptions): TokenVerifier {
  const secret = options.jwtSecret ? new TextEncoder().encode(options.jwtSecret) : undefined;
  const base = options.supabaseUrl?.replace(/\/+$/, "");
  const jwks = base
    ? createRemoteJWKSet(new URL(`${base}/auth/v1/.well-known/jwks.json`))
    : undefined;
  if (!secret && !jwks)
    throw new Error("Token verification needs SUPABASE_URL or SUPABASE_JWT_SECRET");

  const verifyOptions = {
    audience: options.audience ?? "authenticated",
    ...(base ? { issuer: `${base}/auth/v1` } : {}),
  };

  return async (token) => {
    let payload: JWTPayload;
    try {
      const { alg } = decodeProtectedHeader(token);
      if (alg === "HS256") {
        if (!secret) throw new TokenError("unsupported token algorithm");
        ({ payload } = await jwtVerify(token, secret, { ...verifyOptions, algorithms: ["HS256"] }));
      } else {
        if (!jwks) throw new TokenError("unsupported token algorithm");
        ({ payload } = await jwtVerify(token, jwks, {
          ...verifyOptions,
          algorithms: ["RS256", "ES256", "EdDSA"],
        }));
      }
    } catch (error) {
      if (error instanceof TokenError) throw error;
      throw new TokenError("invalid or expired token", { cause: error });
    }
    if (typeof payload.sub !== "string" || !UUID.test(payload.sub)) {
      throw new TokenError("token has no user subject");
    }
    return {
      userId: payload.sub,
      email: typeof payload.email === "string" ? payload.email.toLowerCase() : undefined,
    };
  };
}
