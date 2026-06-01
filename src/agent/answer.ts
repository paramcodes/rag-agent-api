import { config } from '../config.js';
import { logger, requestContext } from '../observability/index.js';
import type { SearchResult } from '../retrieval/vector.js';

export interface AnswerResult {
  answer: string;
  sources: {
    text: string;
    sourceName: string;
    sourceType: string;
    level: number;
    score: number;
  }[];
}

export async function generateAnswer(
  query: string,
  context: SearchResult[]
): Promise<AnswerResult> {
  const requestId = requestContext.getId();

  logger.info({ requestId, contextChunks: context.length }, 'Generating answer');

  // Build context string with source labels
  const contextStr = context
    .map((c, i) => `[${i + 1}] (${c.sourceName}, ${c.sourceType}, tree level ${c.level})\n${c.text}`)
    .join('\n\n---\n\n');

  const prompt = `You are a precise question-answering assistant.
Answer the question using ONLY the provided context.
If the context doesn't contain enough information, say so clearly.
Cite sources using [1], [2] etc. notation.

CONTEXT:
${contextStr}

QUESTION:
${query}

ANSWER:`;

  const response = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key=${config.gemini.apiKey}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }],
        generationConfig: {
          temperature: 0.1,    // low temp = factual, consistent answers
          maxOutputTokens: 1024,
        },
      }),
    }
  );

  if (!response.ok) {
    throw new Error(`Gemini error: ${response.status}`);
  }

  const data = await response.json() as any;
  const answer = data.candidates?.[0]?.content?.parts?.[0]?.text ?? 'Could not generate answer.';

  logger.info({ requestId }, 'Answer generated');

  return {
    answer,
    sources: context.map(c => ({
      text: c.text.slice(0, 200) + '...',   // truncate for response size
      sourceName: c.sourceName,
      sourceType: c.sourceType,
      level: c.level,
      score: c.score,
    })),
  };
}