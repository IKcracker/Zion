import type { IncomingHttpHeaders, ServerResponse } from "node:http";
import { Readable } from "node:stream";
import type { ReadableStream as NodeReadableStream } from "node:stream/web";

/** Bridges Node HTTP (Fastify / node:http) to the SDK's web-standard MCP handler. */
export function toWebRequest(input: {
  url: string;
  method: string;
  headers: IncomingHttpHeaders;
  body?: unknown;
}): Request {
  const headers = new Headers();
  for (const [name, value] of Object.entries(input.headers)) {
    if (value === undefined || name.startsWith(":")) continue;
    for (const v of Array.isArray(value) ? value : [value]) headers.append(name, v);
  }
  const hasBody = input.method !== "GET" && input.method !== "HEAD" && input.body !== undefined;
  if (hasBody) headers.set("content-type", "application/json");
  headers.delete("content-length");
  return new Request(input.url, {
    method: input.method,
    headers,
    body: hasBody
      ? typeof input.body === "string"
        ? input.body
        : JSON.stringify(input.body)
      : undefined,
  });
}

/** Writes a web Response to a Node ServerResponse, streaming SSE bodies as they arrive. */
export async function writeWebResponse(res: ServerResponse, response: Response): Promise<void> {
  res.statusCode = response.status;
  response.headers.forEach((value, name) => res.setHeader(name, value));
  if (!response.body) {
    res.end();
    return;
  }
  await new Promise<void>((resolve, reject) => {
    const stream = Readable.fromWeb(response.body as NodeReadableStream);
    stream.on("error", reject);
    res.on("close", () => {
      stream.destroy();
      resolve();
    });
    stream.pipe(res);
  });
}
