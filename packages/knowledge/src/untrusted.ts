/**
 * Untrusted text in model context (D-070). Documents, tickets, tool results, attachments and event
 * input are wrapped in a tag marked trust="untrusted". The text inside must not be able to close
 * its wrapper (or open another) and continue as if it were instructions, so every Zion wrapper
 * tag in it is escaped. Escaping, unlike stripping, never joins fragments into a new tag, so one
 * pass is enough.
 */
const WRAPPER_TAG =
  /<(?=\/?\s*(?:evidence|tool_result|knowledge|knowledge_sources|attachment|ticket|input)\b)/gi;

export function escapeWrapperTags(text: string): string {
  return text.replace(WRAPPER_TAG, "&lt;");
}

/** `<tag attr="…" trust="untrusted">body</tag>` with the body's wrapper tags escaped. */
export function untrustedBlock(
  tag: string,
  body: string,
  attributes: Record<string, string> = {},
): string {
  const attrs = Object.entries(attributes)
    .map(([key, value]) => ` ${key}="${value.replace(/["<>&]/g, "_")}"`)
    .join("");
  return `<${tag}${attrs} trust="untrusted">\n${escapeWrapperTags(body)}\n</${tag}>`;
}
