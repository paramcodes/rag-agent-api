import { logger, requestContext } from '../observability/index.js';
import type { IngestResult, RawChunk } from '../types.js';

// File extensions we care about — ignore binaries, lockfiles, etc.
const CODE_EXTENSIONS = new Set([
  '.ts', '.tsx', '.js', '.jsx', '.py', '.go', '.rs',
  '.java', '.cpp', '.c', '.h', '.cs', '.rb', '.php',
  '.md', '.mdx', '.txt', '.yaml', '.yml', '.json',
  '.toml', '.env.example', '.sql', '.graphql', '.prisma',
]);

const IGNORED_DIRS = new Set([
  'node_modules', '.git', 'dist', 'build', '.next',
  '__pycache__', '.cache', 'coverage', '.turbo',
]);

export async function ingestCodeFile(
  content: string,
  filepath: string
): Promise<IngestResult> {
  const requestId = requestContext.getId();
  logger.info({ requestId, filepath }, 'Starting code file ingestion');

  const ext = '.' + filepath.split('.').pop();

  if (!CODE_EXTENSIONS.has(ext)) {
    throw new Error(`Unsupported file extension: ${ext}`);
  }

  // For code files, each chunk = one logical block
  // We split on double newlines (blank lines between functions/classes)
  const blocks = content
    .split(/\n{2,}/)
    .map(b => b.trim())
    .filter(b => b.length > 20);

  const chunks: RawChunk[] = blocks.map((text, i) => ({
    text,
    sourceType: 'code',
    sourceName: filepath,
    metadata: {
      filepath,
      extension: ext,
      blockIndex: i,
    },
  }));

  logger.info({ requestId, filepath, chunks: chunks.length }, 'Code ingestion complete');

  return {
    chunks,
    totalChunks: chunks.length,
    sourceName: filepath,
    sourceType: 'code',
  };
}

export { CODE_EXTENSIONS, IGNORED_DIRS };