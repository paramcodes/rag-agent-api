import { config } from '../config.js';
import { logger, requestContext } from '../observability/index.js';
import type { IngestResult, RawChunk } from '../types.js';

export async function ingestImage(
  buffer: Buffer,
  filename: string,
  mimeType: string
): Promise<IngestResult> {
  const requestId = requestContext.getId();
  logger.info({ requestId, filename }, 'Starting image ingestion');

  // Convert buffer to base64 for Gemini Vision
  const base64 = buffer.toString('base64');

  // Ask Gemini to describe everything in the image in detail
  const response = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key=${config.gemini.apiKey}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{
          parts: [
            {
              inline_data: {
                mime_type: mimeType,
                data: base64,
              },
            },
            {
              text: `Analyze this image in full detail. Extract and describe:
1. All visible text (exact words, labels, titles)
2. Diagrams, charts, or graphs (describe structure and data)
3. Code snippets (transcribe exactly)
4. Key visual elements and their relationships
5. Any tables (reproduce as text)

Be exhaustive. This description will be used to answer questions about this image.`,
            },
          ],
        }],
      }),
    }
  );

  if (!response.ok) {
    throw new Error(`Gemini Vision failed: ${response.status}`);
  }

  const data = await response.json() as any;
  const description = data.candidates?.[0]?.content?.parts?.[0]?.text;

  if (!description) {
    throw new Error('Gemini returned no description for image');
  }

  logger.info({ requestId, filename, descriptionLength: description.length }, 'Image ingestion complete');

  const chunks: RawChunk[] = [{
    text: description,
    sourceType: 'image',
    sourceName: filename,
    metadata: {
      filename,
      mimeType,
      processedBy: 'gemini-2.0-flash-vision',
    },
  }];

  return {
    chunks,
    totalChunks: 1,
    sourceName: filename,
    sourceType: 'image',
  };
}