import { closeOnSignals } from "@zion/http";
import { buildGateway, loadGatewayEnv } from "./app";

const env = loadGatewayEnv();
const app = await buildGateway(env);
closeOnSignals(app);
await app.listen({ host: env.MCP_GATEWAY_HOST, port: env.MCP_GATEWAY_PORT });
