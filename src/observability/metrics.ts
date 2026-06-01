// Simple in-memory metrics store
// Prometheus-compatible format on export

interface Counter {
  type: 'counter';
  help: string;
  values: Map<string, number>;
}

interface Histogram {
  type: 'histogram';
  help: string;
  buckets: number[];
  values: Map<string, { count: number; sum: number; buckets: Map<number, number> }>;
}

type Metric = Counter | Histogram;

class MetricsRegistry {
  private metrics = new Map<string, Metric>();

  counter(name: string, help: string) {
    if (!this.metrics.has(name)) {
      this.metrics.set(name, { type: 'counter', help, values: new Map() });
    }
    return {
      inc: (labels: Record<string, string> = {}, value = 1) => {
        const metric = this.metrics.get(name) as Counter;
        const key = labelKey(labels);
        metric.values.set(key, (metric.values.get(key) ?? 0) + value);
      },
    };
  }

  histogram(name: string, help: string, buckets = [50, 100, 200, 500, 1000, 2000]) {
    if (!this.metrics.has(name)) {
      this.metrics.set(name, {
        type: 'histogram',
        help,
        buckets,
        values: new Map(),
      });
    }
    return {
      observe: (labels: Record<string, string> = {}, value: number) => {
        const metric = this.metrics.get(name) as Histogram;
        const key = labelKey(labels);

        if (!metric.values.has(key)) {
          metric.values.set(key, {
            count: 0,
            sum: 0,
            buckets: new Map(metric.buckets.map(b => [b, 0])),
          });
        }

        const entry = metric.values.get(key)!;
        entry.count++;
        entry.sum += value;

        for (const bucket of metric.buckets) {
          if (value <= bucket) {
            entry.buckets.set(bucket, (entry.buckets.get(bucket) ?? 0) + 1);
          }
        }
      },
      // Returns a timer function — call it when done to record duration
      startTimer: (labels: Record<string, string> = {}) => {
        const start = Date.now();
        return () => {
          const duration = Date.now() - start;
          this.metrics.get(name) &&
            (this.metrics.get(name) as Histogram) &&
            (() => {
              const metric = this.metrics.get(name) as Histogram;
              const key = labelKey(labels);
              if (!metric.values.has(key)) {
                metric.values.set(key, {
                  count: 0,
                  sum: 0,
                  buckets: new Map(metric.buckets.map(b => [b, 0])),
                });
              }
              const entry = metric.values.get(key)!;
              entry.count++;
              entry.sum += duration;
              for (const bucket of metric.buckets) {
                if (duration <= bucket) {
                  entry.buckets.set(bucket, (entry.buckets.get(bucket) ?? 0) + 1);
                }
              }
            })();
          return duration;
        };
      },
    };
  }

  // Export in Prometheus text format
  export(): string {
    const lines: string[] = [];

    for (const [name, metric] of this.metrics) {
      lines.push(`# HELP ${name} ${metric.help}`);
      lines.push(`# TYPE ${name} ${metric.type}`);

      if (metric.type === 'counter') {
        for (const [labelStr, value] of metric.values) {
          const l = labelStr ? `{${labelStr}}` : '';
          lines.push(`${name}${l} ${value}`);
        }
      }

      if (metric.type === 'histogram') {
        for (const [labelStr, entry] of metric.values) {
          const base = labelStr ? `,${labelStr}` : '';
          for (const [bucket, count] of entry.buckets) {
            lines.push(`${name}_bucket{le="${bucket}"${base}} ${count}`);
          }
          lines.push(`${name}_bucket{le="+Inf"${base}} ${entry.count}`);
          lines.push(`${name}_sum${labelStr ? `{${labelStr}}` : ''} ${entry.sum}`);
          lines.push(`${name}_count${labelStr ? `{${labelStr}}` : ''} ${entry.count}`);
        }
      }
    }

    return lines.join('\n') + '\n';
  }
}

function labelKey(labels: Record<string, string>): string {
  return Object.entries(labels)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([k, v]) => `${k}="${v}"`)
    .join(',');
}

// Singleton registry
export const registry = new MetricsRegistry();

// Define all your metrics here
export const metrics = {
  httpRequests: registry.counter(
    'atlas_http_requests_total',
    'Total HTTP requests'
  ),
  httpErrors: registry.counter(
    'atlas_http_errors_total',
    'Total HTTP errors'
  ),
  httpDuration: registry.histogram(
    'atlas_http_duration_ms',
    'HTTP request duration in ms',
    [50, 100, 200, 500, 1000, 2000, 5000]
  ),
  ingestTotal: registry.counter(
    'atlas_ingest_total',
    'Total ingestion operations'
  ),
  ingestDuration: registry.histogram(
    'atlas_ingest_duration_ms',
    'Ingestion duration in ms',
    [500, 1000, 2000, 5000, 10000, 30000]
  ),
  queryTotal: registry.counter(
    'atlas_query_total',
    'Total query operations'
  ),
  queryDuration: registry.histogram(
    'atlas_query_duration_ms',
    'Query duration in ms',
    [100, 200, 500, 1000, 2000, 5000]
  ),
  treeNodes: registry.counter(
    'atlas_tree_nodes_total',
    'Total RAPTOR tree nodes created'
  ),
};