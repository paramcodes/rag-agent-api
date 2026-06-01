const required = (key: string): string => {
  const val = process.env[key];
  if (!val) throw new Error(`Missing required env var: ${key}`);
  return val;
};

export const config = {
  port: parseInt(process.env.PORT ?? '3001'),
  nodeEnv: process.env.NODE_ENV ?? 'development',

  jina: {
    apiKey: required('JINA_API_KEY'),
    baseUrl: 'https://api.jina.ai/v1',
  },

  gemini: {
    apiKey: required('GEMINI_API_KEY'),
  },

  db: {
    url: required('DATABASE_URL'),
  },

  neo4j: {
    uri: required('NEO4J_URI'),
    user: required('NEO4J_USER'),
    password: required('NEO4J_PASSWORD'),
  },

  docling: {
    url: process.env.DOCLING_URL ?? 'http://localhost:8000',
  },

  raptor: {
    url: process.env.RAPTOR_URL ?? 'http://localhost:8001',
  },
} as const;