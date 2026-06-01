CREATE EXTENSION IF NOT EXISTS vector;

ALTER TABLE nodes ADD COLUMN embedding vector(1024);

CREATE INDEX nodes_embedding_idx 
  ON nodes USING hnsw (embedding vector_cosine_ops);

CREATE INDEX nodes_text_search_idx 
  ON nodes USING gin(to_tsvector('english', text));