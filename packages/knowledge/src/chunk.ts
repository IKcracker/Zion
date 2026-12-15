import type { TextBlock } from "./extract";

/**
 * Chunking (ZION-059). Sections follow the document's headings so each chunk carries its heading
 * path for citations; long sections are split at paragraph, line, sentence and finally word
 * boundaries, with a small overlap so a fact cut at a boundary is still found.
 */
export interface Chunk {
  ordinal: number;
  /** Heading path, e.g. "Deployment › Rollback". */
  heading: string;
  page: number | null;
  content: string;
  tokenCount: number;
}

export interface ChunkOptions {
  maxChars?: number;
  overlapChars?: number;
}

/** Rough token estimate (≈4 characters per token) — the same rule the AI layer uses. */
export const estimateChunkTokens = (text: string) => Math.ceil(text.length / 4);

function splitLong(text: string, max: number): string[] {
  if (text.length <= max) return [text];
  for (const separator of ["\n", /(?<=[.!?])\s+/, " "] as const) {
    const parts = text.split(separator).filter((p) => p.length > 0);
    if (parts.length < 2) continue;
    const joiner = separator === "\n" ? "\n" : " ";
    const out: string[] = [];
    let current = "";
    for (const part of parts) {
      if (current && current.length + joiner.length + part.length > max) {
        out.push(current);
        current = part;
      } else {
        current = current ? current + joiner + part : part;
      }
    }
    if (current) out.push(current);
    return out.flatMap((p) => splitLong(p, max));
  }
  const out: string[] = [];
  for (let i = 0; i < text.length; i += max) out.push(text.slice(i, i + max));
  return out;
}

/** The end of the previous chunk, starting at a word boundary. */
function overlapTail(text: string, size: number): string {
  if (size <= 0 || text.length <= size) return "";
  const tail = text.slice(-size);
  const space = tail.search(/\s/);
  return space >= 0 ? tail.slice(space).trim() : "";
}

export function chunkBlocks(blocks: TextBlock[], options: ChunkOptions = {}): Chunk[] {
  const max = options.maxChars ?? 2800;
  const overlap = options.overlapChars ?? 250;
  const chunks: Chunk[] = [];
  const headings: string[] = [];
  let buffer = "";
  let fresh = false;
  let page: number | null = null;
  let heading = "";

  const flush = (carry: boolean) => {
    if (fresh && buffer.trim()) {
      const content = buffer.trim();
      chunks.push({
        ordinal: chunks.length,
        heading,
        page,
        content,
        tokenCount: estimateChunkTokens(content),
      });
    }
    buffer = carry && fresh ? overlapTail(buffer, overlap) : "";
    fresh = false;
  };

  for (const block of blocks) {
    if (block.level) {
      flush(false);
      headings.length = block.level - 1;
      headings[block.level - 1] = block.text.replace(/\s+/g, " ").slice(0, 160);
      heading = headings.filter(Boolean).join(" › ").slice(0, 500);
      page = block.page ?? page;
      continue;
    }
    for (const piece of splitLong(block.text, max - overlap)) {
      if (fresh && buffer.length + 2 + piece.length > max) flush(true);
      if (!fresh) page = block.page ?? null;
      buffer = buffer ? `${buffer}\n\n${piece}` : piece;
      fresh = true;
    }
  }
  flush(false);
  return chunks;
}

/** Text sent to the embedding model: the heading path gives the chunk its context. */
export const embeddingText = (chunk: Pick<Chunk, "heading" | "content">) =>
  chunk.heading ? `${chunk.heading}\n\n${chunk.content}` : chunk.content;
