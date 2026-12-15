import { unzipSync } from "fflate";

import { decodeText, KnowledgeFileError, MEDIA_TYPES, type KnowledgeMediaType } from "./files";

/**
 * Text extraction (ZION-058). Runs in the ingestion worker, never in a request. Document content is
 * data only: nothing in it is executed (pdf.js runs without scripting or eval, DOCX is read as XML
 * text), and extraction is bounded in pages, decompressed size and characters.
 */
export interface TextBlock {
  text: string;
  /** Heading level 1–6; absent for body text. */
  level?: number;
  page?: number | null;
}

export interface Extracted {
  blocks: TextBlock[];
  pageCount: number | null;
  charCount: number;
}

export const MAX_PAGES = 500;
export const MAX_CHARS = 2_000_000;
const MAX_DOCX_XML_BYTES = 40 * 1024 * 1024;

function paragraphs(text: string, page: number | null = null): TextBlock[] {
  return text
    .replace(/\r\n?/g, "\n")
    .split(/\n[ \t]*\n/)
    .map((p) => p.trim())
    .filter(Boolean)
    .map((p) => ({ text: p, page }));
}

/** Markdown: ATX headings start sections; fenced code stays in one block. */
export function markdownBlocks(source: string): TextBlock[] {
  const blocks: TextBlock[] = [];
  let buffer: string[] = [];
  let fence: string | null = null;
  const flush = () => {
    const text = buffer.join("\n").trim();
    if (text) blocks.push({ text });
    buffer = [];
  };
  for (const line of source.replace(/\r\n?/g, "\n").split("\n")) {
    const fenceMatch = /^\s{0,3}(`{3,}|~{3,})/.exec(line);
    if (fence) {
      buffer.push(line);
      if (fenceMatch && fenceMatch[1]!.startsWith(fence)) {
        fence = null;
        flush();
      }
      continue;
    }
    if (fenceMatch) {
      flush();
      fence = fenceMatch[1]!.slice(0, 3);
      buffer.push(line);
      continue;
    }
    const heading = /^\s{0,3}(#{1,6})\s+(.*?)\s*#*\s*$/.exec(line);
    if (heading) {
      flush();
      if (heading[2]) blocks.push({ text: heading[2], level: heading[1]!.length });
      continue;
    }
    if (!line.trim()) flush();
    else buffer.push(line);
  }
  flush();
  return blocks;
}

const ENTITIES: Record<string, string> = { lt: "<", gt: ">", amp: "&", quot: '"', apos: "'" };
function decodeXml(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, code: string) => {
    if (code[0] === "#") {
      const n =
        code[1] === "x" || code[1] === "X" ? parseInt(code.slice(2), 16) : Number(code.slice(1));
      return Number.isInteger(n) && n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : "";
    }
    return ENTITIES[code.toLowerCase()] ?? whole;
  });
}

function runText(xml: string): string {
  let out = "";
  for (const m of xml.matchAll(/<w:t(?:\s[^>]*)?>([^<]*)<\/w:t>|<w:(tab|br|cr)\b[^>]*\/>/g)) {
    if (m[1] !== undefined) out += decodeXml(m[1]);
    else out += m[2] === "tab" ? "\t" : "\n";
  }
  return out.trim();
}

/** WordprocessingML → paragraphs, headings (Title/HeadingN styles) and table rows. */
export function docxBlocks(documentXml: string): TextBlock[] {
  const blocks: TextBlock[] = [];
  const body = /<w:body\b[\s\S]*<\/w:body>/.exec(documentXml)?.[0] ?? documentXml;
  for (const m of body.matchAll(/<w:tr[\s>][\s\S]*?<\/w:tr>|<w:p[\s>][\s\S]*?<\/w:p>/g)) {
    const xml = m[0];
    if (xml.startsWith("<w:tr")) {
      const cells = [...xml.matchAll(/<w:tc[\s>][\s\S]*?<\/w:tc>/g)].map((c) =>
        [...c[0].matchAll(/<w:p[\s>][\s\S]*?<\/w:p>/g)].map((p) => runText(p[0])).join(" "),
      );
      const row = cells.join(" | ").trim();
      if (row.replace(/[|\s]/g, "")) blocks.push({ text: row });
      continue;
    }
    const text = runText(xml);
    if (!text) continue;
    const style = /<w:pStyle\s+w:val="([^"]+)"/.exec(xml)?.[1] ?? "";
    const level = /^title$/i.test(style) ? 1 : Number(/^heading\s?([1-6])$/i.exec(style)?.[1] ?? 0);
    blocks.push(level ? { text, level } : { text });
  }
  return blocks;
}

function docxDocumentXml(bytes: Uint8Array): string {
  let files: Record<string, Uint8Array>;
  try {
    files = unzipSync(bytes, {
      filter: (file) =>
        file.name === "word/document.xml" &&
        file.originalSize <= MAX_DOCX_XML_BYTES &&
        file.originalSize <= Math.max(file.size, 1) * 200,
    });
  } catch {
    throw new KnowledgeFileError("The Word document could not be opened.");
  }
  const xml = files["word/document.xml"];
  if (!xml) throw new KnowledgeFileError("The Word document has no readable body.");
  return new TextDecoder("utf-8").decode(xml);
}

interface PdfTextItem {
  str?: string;
  hasEOL?: boolean;
}

async function pdfBlocks(bytes: Uint8Array): Promise<{ blocks: TextBlock[]; pageCount: number }> {
  const { getDocument } = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const task = getDocument({
    data: new Uint8Array(bytes),
    enableXfa: false,
    disableFontFace: true,
    useSystemFonts: false,
    stopAtErrors: false,
    verbosity: 0,
  });
  let document: Awaited<typeof task.promise>;
  try {
    document = await task.promise;
  } catch (error) {
    await task.destroy().catch(() => {});
    const name = (error as { name?: string }).name;
    throw new KnowledgeFileError(
      name === "PasswordException"
        ? "The PDF is password-protected."
        : "The PDF could not be opened.",
    );
  }
  try {
    if (document.numPages > MAX_PAGES) {
      throw new KnowledgeFileError(`The PDF has more than ${MAX_PAGES} pages.`);
    }
    const blocks: TextBlock[] = [];
    let chars = 0;
    for (let n = 1; n <= document.numPages; n++) {
      const page = await document.getPage(n);
      const content = await page.getTextContent();
      let text = "";
      for (const item of content.items as PdfTextItem[]) {
        text += item.str ?? "";
        if (item.hasEOL) text += "\n";
      }
      page.cleanup();
      chars += text.length;
      if (chars > MAX_CHARS) throw new KnowledgeFileError("The PDF has too much text.");
      blocks.push(...paragraphs(text, n));
    }
    return { blocks, pageCount: document.numPages };
  } finally {
    await task.destroy().catch(() => {});
  }
}

export async function extractText(
  mediaType: KnowledgeMediaType | string,
  bytes: Uint8Array,
): Promise<Extracted> {
  let blocks: TextBlock[];
  let pageCount: number | null = null;
  switch (mediaType) {
    case MEDIA_TYPES.pdf:
      ({ blocks, pageCount } = await pdfBlocks(bytes));
      break;
    case MEDIA_TYPES.docx:
      blocks = docxBlocks(docxDocumentXml(bytes));
      break;
    case MEDIA_TYPES.markdown:
      blocks = markdownBlocks(decodeText(bytes));
      break;
    case MEDIA_TYPES.text:
      blocks = paragraphs(decodeText(bytes));
      break;
    default:
      throw new KnowledgeFileError("This file type is not supported.");
  }
  const charCount = blocks.reduce((sum, b) => sum + b.text.length, 0);
  if (charCount > MAX_CHARS) throw new KnowledgeFileError("The document has too much text.");
  if (!blocks.some((b) => !b.level)) {
    throw new KnowledgeFileError(
      "No text was found. Scanned documents need OCR, which Zion does not support yet.",
    );
  }
  return { blocks, pageCount, charCount };
}
