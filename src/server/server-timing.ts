import { AsyncLocalStorage } from 'node:async_hooks';

interface TimingStore {
  startedAt: number;
  marks: Map<string, number>;
}

const timingStorage = new AsyncLocalStorage<TimingStore>();

export function isServerTimingEnabled(): boolean {
  return (
    process.env.NODE_ENV !== 'production' ||
    process.env.VERCEL_ENV === 'preview' ||
    process.env.ENABLE_SERVER_TIMING === 'true'
  );
}

export async function runWithServerTiming<T>(
  fn: () => Promise<T>,
): Promise<{ result: T; header: string | null }> {
  if (!isServerTimingEnabled()) {
    return { result: await fn(), header: null };
  }
  const store: TimingStore = {
    startedAt: performance.now(),
    marks: new Map(),
  };
  const result = await timingStorage.run(store, fn);
  const total = Math.max(0, performance.now() - store.startedAt);
  const parts: string[] = [];
  for (const [name, ms] of store.marks.entries()) {
    parts.push(`${name};dur=${ms.toFixed(1)}`);
  }
  parts.push(`total;dur=${total.toFixed(1)}`);
  return { result, header: parts.join(', ') };
}

export function recordTiming(name: string, durationMs: number): void {
  const store = timingStorage.getStore();
  if (!store || !Number.isFinite(durationMs)) return;
  const prev = store.marks.get(name) ?? 0;
  store.marks.set(name, prev + Math.max(0, durationMs));
}

export async function measureTiming<T>(name: string, fn: () => Promise<T>): Promise<T> {
  const store = timingStorage.getStore();
  if (!store) return fn();
  const start = performance.now();
  try {
    return await fn();
  } finally {
    recordTiming(name, performance.now() - start);
  }
}

export function attachServerTiming(response: Response, header: string | null): Response {
  if (!header) return response;
  try {
    response.headers.set('Server-Timing', header);
    return response;
  } catch {
    const clonedHeaders = new Headers(response.headers);
    clonedHeaders.set('Server-Timing', header);
    return new Response(response.body, {
      status: response.status,
      statusText: response.statusText,
      headers: clonedHeaders,
    });
  }
}
