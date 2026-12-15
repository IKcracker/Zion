import { closeOnSignals } from "@zion/http";
import { buildApi } from "./app";
import { loadApiEnv } from "./env";

const env = loadApiEnv();
const app = await buildApi(env);
closeOnSignals(app);
await app.listen({ host: env.API_HOST, port: env.API_PORT });
