import { jwtVerify, SignJWT } from "jose";
import { TokenError } from "./tokens";

/**
 * Access tokens for external MCP clients (ZION-037, blueprint §21): short-lived, signed (HS256 with
 * a server-only secret), audience-bound and revocable — the `jti` is the id of an
 * `external_client_registrations` row, which the gateway checks on every request. The `zmcp_`
 * prefix makes leaked tokens easy to recognise and redact.
 */
export const MCP_TOKEN_ISSUER = "zion";
export const MCP_TOKEN_AUDIENCE = "zion-mcp";
export const MCP_TOKEN_PREFIX = "zmcp_";
export const MCP_TOKEN_MAX_DAYS = 90;

export interface McpTokenClaims {
  tokenId: string;
  userId: string;
  organisationId: string;
  projectId: string;
  environmentId: string;
  scopes: string[];
  expiresAt: Date;
}

const key = (secret: string) => {
  if (secret.length < 32) throw new Error("ZION_MCP_TOKEN_SECRET must be at least 32 characters.");
  return new TextEncoder().encode(secret);
};

export async function signMcpToken(secret: string, claims: McpTokenClaims): Promise<string> {
  const jwt = await new SignJWT({
    organisation_id: claims.organisationId,
    project_id: claims.projectId,
    environment_id: claims.environmentId,
    scopes: claims.scopes,
  })
    .setProtectedHeader({ alg: "HS256", typ: "JWT" })
    .setIssuer(MCP_TOKEN_ISSUER)
    .setAudience(MCP_TOKEN_AUDIENCE)
    .setSubject(claims.userId)
    .setJti(claims.tokenId)
    .setIssuedAt()
    .setExpirationTime(Math.floor(claims.expiresAt.getTime() / 1000))
    .sign(key(secret));
  return `${MCP_TOKEN_PREFIX}${jwt}`;
}

const str = (value: unknown) => (typeof value === "string" && value ? value : undefined);

export function createMcpTokenVerifier(secret: string) {
  const secretKey = key(secret);
  return async (token: string): Promise<McpTokenClaims> => {
    if (!token.startsWith(MCP_TOKEN_PREFIX)) throw new TokenError("not a Zion MCP token");
    try {
      const { payload } = await jwtVerify(token.slice(MCP_TOKEN_PREFIX.length), secretKey, {
        issuer: MCP_TOKEN_ISSUER,
        audience: MCP_TOKEN_AUDIENCE,
        algorithms: ["HS256"],
      });
      const claims = {
        tokenId: str(payload.jti),
        userId: str(payload.sub),
        organisationId: str(payload.organisation_id),
        projectId: str(payload.project_id),
        environmentId: str(payload.environment_id),
        scopes: Array.isArray(payload.scopes)
          ? payload.scopes.filter((s) => typeof s === "string")
          : [],
        expiresAt: new Date((payload.exp ?? 0) * 1000),
      };
      const { tokenId, userId, organisationId, projectId, environmentId } = claims;
      if (!tokenId || !userId || !organisationId || !projectId || !environmentId) {
        throw new TokenError("token is missing required claims");
      }
      return { ...claims, tokenId, userId, organisationId, projectId, environmentId };
    } catch (error) {
      if (error instanceof TokenError) throw error;
      throw new TokenError("invalid or expired MCP token");
    }
  };
}
export type McpTokenVerifier = ReturnType<typeof createMcpTokenVerifier>;
