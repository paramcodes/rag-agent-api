import * as cheerio from 'cheerio';
import { logger, requestContext } from '../observability/index.js';
import type { IngestResult, RawChunk } from '../types.js';

export async function ingestURL(url: string): Promise<IngestResult> {
  const requestId = requestContext.getId();
  logger.info({ requestId, url }, 'Starting URL ingestion');

  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`Failed to fetch URL: ${response.status} ${response.statusText}`);
  }

  const html = await response.text();
  const $ = cheerio.load(html);

  // Remove noise — scripts, styles, nav, footer
  $('script, style, nav, footer, header, aside, noscript').remove();

  // Get the page title
  const title = $('title').text().trim();

  // Extract main content — prefer article/main, fallback to body
  const mainEl = $('article, main, [role="main"]');
  const rawText = (mainEl.length ? mainEl : $('body')).text();

  // Clean up whitespace
  const text = rawText
    .replace(/\n{3,}/g, '\n\n')   // collapse multiple blank lines
    .replace(/\t/g, ' ')
    .replace(/ {2,}/g, ' ')
    .trim();

  if (text.length < 100) {
    throw new Error('Could not extract meaningful content from URL');
  }

  // Split into chunks of ~1000 chars with 200 char overlap
  const chunks: RawChunk[] = splitTextIntoChunks(text, 1000, 200).map((chunk, i) => ({
    text: chunk,
    sourceType: 'url',
    sourceName: url,
    metadata: {
      title,
      chunkIndex: i,
      url,
    },
  }));

  logger.info({ requestId, url, chunks: chunks.length }, 'URL ingestion complete');

  return {
    chunks,
    totalChunks: chunks.length,
    sourceName: url,
    sourceType: 'url',
  };
}

// Split text into overlapping chunks
// overlap means the end of chunk N repeats at the start of chunk N+1
// this prevents answers being split across chunk boundaries
function splitTextIntoChunks(
  text: string,
  chunkSize: number,
  overlap: number
): string[] {
  const chunks: string[] = [];
  let start = 0;

  while (start < text.length) {
    const end = Math.min(start + chunkSize, text.length);
    chunks.push(text.slice(start, end));
    start += chunkSize - overlap;  // move forward, but back up by overlap amount
  }

  return chunks;
}