import { config } from '../config.js';
import { logger, requestContext } from '../observability/index.js';
import type { IngestResult, RawChunk } from '../types.js';

interface DoclingSection {
  type: 'paragraph' | 'heading' | 'table' | 'figure';
  text: string;
  level?: number;
  page?: number;
}

interface DoclingResponse {
  filename: string;
  total_pages: number;
  total_sections: number;
  sections: DoclingSection[];
}

export async function ingestPDF(
  buffer: Buffer,
  filename: string
): Promise<IngestResult> {
  const requestId = requestContext.getId();
  logger.info({ requestId, filename }, 'Starting PDF ingestion via Docling');

  // Send PDF to docling service as multipart form
  const formData = new FormData();
  const blob = new Blob([buffer], { type: 'application/pdf' });
  formData.append('file', blob, filename);

  const response = await fetch(`${config.docling.url}/parse/pdf`, {
    method: 'POST',
    body: formData,
  });

  if (!response.ok) {
    const err = await response.text();
    throw new Error(`Docling failed: ${response.status} — ${err}`);
  }

  const parsed = await response.json() as DoclingResponse;

  logger.info({
    requestId,
    filename,
    totalPages: parsed.total_pages,
    totalSections: parsed.total_sections,
  }, 'Docling parsed PDF');

  // Convert sections → RawChunks
  // Key insight: we group sections into smart chunks
  // A heading + its following paragraphs = one chunk (keeps context together)
  const chunks: RawChunk[] = [];
  let currentChunk: DoclingSection[] = [];

  for (const section of parsed.sections) {
    if (section.type === 'heading' && currentChunk.length > 0) {
      // Flush current chunk when we hit a new heading
      chunks.push(buildChunk(currentChunk, filename, parsed.total_pages));
      currentChunk = [];
    }
    currentChunk.push(section);
  }

  // Don't forget the last chunk
  if (currentChunk.length > 0) {
    chunks.push(buildChunk(currentChunk, filename, parsed.total_pages));
  }

  logger.info({ requestId, filename, chunks: chunks.length }, 'PDF ingestion complete');

  return {
    chunks,
    totalChunks: chunks.length,
    sourceName: filename,
    sourceType: 'pdf',
  };
}

function buildChunk(
  sections: DoclingSection[],
  filename: string,
  totalPages: number
): RawChunk {
  // Join sections into one text block
  const text = sections
    .map(s => {
      if (s.type === 'heading') return `## ${s.text}`;
      if (s.type === 'table') return s.text;  // already markdown
      return s.text;
    })
    .join('\n\n');

  const pages = sections
    .map(s => s.page)
    .filter((p): p is number => p != null);

  const startPage = Math.min(...pages);
  const endPage = Math.max(...pages);

  return {
    text,
    sourceType: 'pdf',
    sourceName: filename,
    metadata: {
      startPage,
      endPage,
      totalPages,
      sectionTypes: [...new Set(sections.map(s => s.type))],
    },
  };
}