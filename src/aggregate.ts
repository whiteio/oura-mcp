/** Pure aggregation helpers — no I/O, unit-testable. */

export interface NumericSummary {
  avg: number;
  min: number;
  max: number;
  count: number;
  /** avg of second half minus avg of first half; positive = improving/rising */
  trend?: number;
}

export function round(value: number, decimals = 1): number {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

/** Summarize a list of numbers, ignoring null/undefined entries. */
export function summarize(
  values: Array<number | null | undefined>,
  options: { trend?: boolean; decimals?: number } = {},
): NumericSummary | null {
  const nums = values.filter((v): v is number => typeof v === "number" && Number.isFinite(v));
  if (nums.length === 0) return null;

  const decimals = options.decimals ?? 1;
  const summary: NumericSummary = {
    avg: round(nums.reduce((a, b) => a + b, 0) / nums.length, decimals),
    min: round(Math.min(...nums), decimals),
    max: round(Math.max(...nums), decimals),
    count: nums.length,
  };

  if (options.trend && nums.length >= 4) {
    const mid = Math.floor(nums.length / 2);
    const firstAvg = nums.slice(0, mid).reduce((a, b) => a + b, 0) / mid;
    const secondAvg = nums.slice(mid).reduce((a, b) => a + b, 0) / (nums.length - mid);
    summary.trend = round(secondAvg - firstAvg, decimals);
  }

  return summary;
}

/** Summarize one numeric field across a list of records. */
export function summarizeField<T>(
  records: T[],
  pick: (record: T) => number | null | undefined,
  options: { trend?: boolean; decimals?: number } = {},
): NumericSummary | null {
  return summarize(records.map(pick), options);
}

export function sumField<T>(records: T[], pick: (record: T) => number | null | undefined): number {
  return records.reduce((acc, r) => acc + (pick(r) ?? 0), 0);
}

export interface HeartRateSample {
  bpm: number;
  source: string;
  timestamp: string;
}

export interface HeartRateBucket {
  start: string;
  avg_bpm: number;
  min_bpm: number;
  max_bpm: number;
  samples: number;
}

/** Bucket per-minute HR samples into fixed intervals so responses stay compact. */
export function bucketHeartRate(
  samples: HeartRateSample[],
  bucketMinutes: number,
): HeartRateBucket[] {
  const bucketMs = bucketMinutes * 60_000;
  const buckets = new Map<number, number[]>();

  for (const sample of samples) {
    const t = Date.parse(sample.timestamp);
    if (Number.isNaN(t)) continue;
    const key = Math.floor(t / bucketMs) * bucketMs;
    const list = buckets.get(key);
    if (list) list.push(sample.bpm);
    else buckets.set(key, [sample.bpm]);
  }

  return [...buckets.entries()]
    .sort(([a], [b]) => a - b)
    .map(([start, bpms]) => ({
      start: new Date(start).toISOString(),
      avg_bpm: round(bpms.reduce((a, b) => a + b, 0) / bpms.length),
      min_bpm: Math.min(...bpms),
      max_bpm: Math.max(...bpms),
      samples: bpms.length,
    }));
}

/** Join several per-day record lists into one row per day, sorted ascending. */
export function joinByDay(
  sources: Record<string, Array<{ day: string } & Record<string, unknown>>>,
): Array<Record<string, unknown>> {
  const rows = new Map<string, Record<string, unknown>>();

  for (const [prefix, records] of Object.entries(sources)) {
    for (const record of records) {
      const row = rows.get(record.day) ?? { day: record.day };
      for (const [key, value] of Object.entries(record)) {
        if (key === "day") continue;
        row[`${prefix}_${key}`] = value;
      }
      rows.set(record.day, row);
    }
  }

  return [...rows.values()].sort((a, b) =>
    String(a.day).localeCompare(String(b.day)),
  );
}
