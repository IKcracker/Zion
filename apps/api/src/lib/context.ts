import type { TokenVerifier } from "@zion/auth";
import type { ScopedDatabase } from "@zion/database";

/** Dependencies shared by every route module. */
export interface ApiDeps {
  db: ScopedDatabase;
  verifyToken: TokenVerifier;
}
