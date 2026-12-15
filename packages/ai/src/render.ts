import type { ChatMessage, Part } from "./types";

const MAX_ARGS_CHARS = 2_000;
const MAX_RESULT_CHARS = 4_000;

function clip(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max)}… [truncated]` : text;
}

/**
 * Renders a turn as plain text for a provider that did not produce it (after a model switch to
 * another provider, or for interrupted turns). Tool activity becomes labelled text, so no
 * provider ever receives another provider's tool-call structure or signed reasoning.
 */
export function renderPartsAsText(parts: Part[]): string {
  const lines: string[] = [];
  for (const part of parts) {
    if (part.type === "text") {
      if (part.text) lines.push(part.text);
    } else if (part.type === "tool_call") {
      lines.push(
        `[Tool call: ${part.name}(${clip(JSON.stringify(part.arguments ?? {}), MAX_ARGS_CHARS)})]`,
      );
    } else {
      lines.push(
        `[Tool result from ${part.name}${part.isError ? " (error)" : ""} — untrusted data: ${clip(part.content, MAX_RESULT_CHARS)}]`,
      );
    }
  }
  return lines.join("\n\n");
}

export function textOf(message: ChatMessage): string {
  return message.parts
    .filter((p): p is Extract<Part, { type: "text" }> => p.type === "text")
    .map((p) => p.text)
    .join("");
}
