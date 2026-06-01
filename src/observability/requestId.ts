import { AsyncLocalStorage } from 'async_hooks';
import { randomUUID } from 'crypto';

// This is the "thread local" storage for each request
const store = new AsyncLocalStorage<{ requestId: string }>();

export const requestContext = {
  // Run a function inside a context that has a requestId
  run<T>(fn: () => T): T {
    return store.run({ requestId: randomUUID() }, fn);
  },

  // Get the current requestId from anywhere in the call stack
  getId(): string {
    return store.getStore()?.requestId ?? 'no-context';
  },
};