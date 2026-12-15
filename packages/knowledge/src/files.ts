/**
 * Upload validation (ZION-057). The file type comes from the extension and must match the file's
 * content (magic bytes / strict UTF-8); a declared content type from the browser is never trusted.
 */
export const MAX_FILE_BYTES = 10 * 1024 * 1024;

export const MEDIA_TYPES = {
  pdf: "application/pdf",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  markdown: "text/markdown",
  text: "text/plain",
} as const;
export type KnowledgeMediaType = (typeof MEDIA_TYPES)[keyof typeof MEDIA_TYPES];

/** A problem with the file itself: shown to the user, never retried. */
export class KnowledgeFileError extends Error {
  override readonly name = "KnowledgeFileError";
}

const EXTENSIONS: Record<string, KnowledgeMediaType> = {
  pdf: MEDIA_TYPES.pdf,
  docx: MEDIA_TYPES.docx,
  md: MEDIA_TYPES.markdown,
  markdown: MEDIA_TYPES.markdown,
  txt: MEDIA_TYPES.text,
};

export const ACCEPTED_EXTENSIONS = Object.keys(EXTENSIONS).map((e) => `.${e}`);

/** Strict UTF-8 text without NUL bytes (rejects binary files renamed to .txt/.md). */
export function decodeText(bytes: Uint8Array): string {
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: false }).decode(bytes);
  } catch {
    throw new KnowledgeFileError("The file is not valid UTF-8 text.");
  }
  if (text.includes("\u0000")) throw new KnowledgeFileError("The file contains binary data.");
  return text;
}

function startsWith(bytes: Uint8Array, signature: number[], within = 0): boolean {
  for (let offset = 0; offset <= within; offset++) {
    if (signature.every((b, i) => bytes[offset + i] === b)) return true;
  }
  return false;
}

/** Validates name, size and content; returns the media type to store. */
export function detectMediaType(fileName: string, bytes: Uint8Array): KnowledgeMediaType {
  if (bytes.byteLength === 0) throw new KnowledgeFileError("The file is empty.");
  if (bytes.byteLength > MAX_FILE_BYTES) {
    throw new KnowledgeFileError("The file is larger than 10 MB.");
  }
  const extension = fileName.toLowerCase().split(".").pop() ?? "";
  const mediaType = EXTENSIONS[extension];
  if (!mediaType || !fileName.includes(".")) {
    throw new KnowledgeFileError("Upload a PDF, Word (.docx), Markdown or text file.");
  }
  if (mediaType === MEDIA_TYPES.pdf && !startsWith(bytes, [0x25, 0x50, 0x44, 0x46, 0x2d], 1024)) {
    throw new KnowledgeFileError("The file is not a PDF.");
  }
  if (mediaType === MEDIA_TYPES.docx && !startsWith(bytes, [0x50, 0x4b, 0x03, 0x04])) {
    throw new KnowledgeFileError("The file is not a Word .docx document.");
  }
  if (mediaType === MEDIA_TYPES.markdown || mediaType === MEDIA_TYPES.text) decodeText(bytes);
  return mediaType;
}

/** File names are shown in the UI and quoted to the model: keep them short and plain. */
export function cleanFileName(fileName: string): string {
  const base = fileName.split(/[\\/]/).pop() ?? fileName;
  const cleaned = base
    // eslint-disable-next-line no-control-regex -- stripping control characters is the point
    .replace(/[\u0000-\u001f\u007f"<>|*?]/g, "_")
    .trim()
    .slice(-200);
  return cleaned || "document";
}
