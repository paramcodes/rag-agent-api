export type SourceType = 'pdf' | 'image' | 'code' | 'url';

export interface RawChunk {
  text: string;
  sourceType: SourceType;
  sourceName: string;
  metadata: Record<string, unknown>;
}

export interface IngestResult {
  chunks: RawChunk[];
  totalChunks: number;
  sourceName: string;
  sourceType: SourceType;
}