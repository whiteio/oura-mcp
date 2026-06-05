import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { OuraApiError, OuraClient } from "./oura-client.js";
import {
  bucketHeartRate,
  joinByDay,
  round,
  summarizeField,
  sumField,
  type HeartRateSample,
} from "./aggregate.js";

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

const dateRangeShape = {
  start_date: z
    .string()
    .regex(DATE_RE)
    .optional()
    .describe("Range start, YYYY-MM-DD. Defaults to 7 days ago."),
  end_date: z
    .string()
    .regex(DATE_RE)
    .optional()
    .describe("Range end (inclusive), YYYY-MM-DD. Defaults to today."),
};

function isoDate(d: Date): string {
  return d.toISOString().slice(0, 10);
}

function resolveRange(args: { start_date?: string; end_date?: string }): {
  start_date: string;
  end_date: string;
} {
  const end = args.end_date ?? isoDate(new Date());
  const start =
    args.start_date ?? isoDate(new Date(Date.parse(`${end}T00:00:00Z`) - 7 * 86_400_000));
  return { start_date: start, end_date: end };
}

type ToolResult = {
  content: Array<{ type: "text"; text: string }>;
  isError?: boolean;
};

function ok(payload: unknown): ToolResult {
  return { content: [{ type: "text", text: JSON.stringify(payload) }] };
}

function asToolError(error: unknown): ToolResult {
  const message =
    error instanceof OuraApiError ? error.message : `Unexpected error: ${String(error)}`;
  return { content: [{ type: "text", text: message }], isError: true };
}

const secondsToHours = (s: number | null | undefined): number | null =>
  typeof s === "number" ? round(s / 3600, 2) : null;

export function registerTools(server: McpServer, client: OuraClient): void {
  const rangeTool = (
    name: string,
    description: string,
    handler: (range: { start_date: string; end_date: string }) => Promise<unknown>,
  ) => {
    server.tool(name, description, dateRangeShape, async (args) => {
      try {
        return ok(await handler(resolveRange(args)));
      } catch (error) {
        return asToolError(error);
      }
    });
  };

  server.tool(
    "get_personal_info",
    "Returns the athlete's Oura profile: age, weight (kg), height (m), biological sex, email.",
    {},
    async () => {
      try {
        return ok(await client.fetchOne("personal_info"));
      } catch (error) {
        return asToolError(error);
      }
    },
  );

  server.tool(
    "get_ring_configuration",
    "Returns Oura ring hardware details: color, design, firmware version, hardware type, size.",
    {},
    async () => {
      try {
        return ok(await client.fetchOne("ring_configuration"));
      } catch (error) {
        return asToolError(error);
      }
    },
  );

  rangeTool(
    "get_daily_sleep",
    "Daily sleep scores over a date range. Returns { summary, series }: summary has avg/min/max/trend of the sleep score plus per-contributor averages; series has one record per day with score and contributors (deep_sleep, efficiency, latency, rem_sleep, restfulness, timing, total_sleep).",
    async (range) => {
      interface DailySleep {
        day: string;
        score: number | null;
        contributors: Record<string, number | null>;
      }
      const records = await client.fetchAll<DailySleep>("daily_sleep", range);
      const contributorKeys = [...new Set(records.flatMap((r) => Object.keys(r.contributors)))];
      return {
        range,
        summary: {
          sleep_score: summarizeField(records, (r) => r.score, { trend: true }),
          contributors: Object.fromEntries(
            contributorKeys.map((key) => [
              key,
              summarizeField(records, (r) => r.contributors[key])?.avg ?? null,
            ]),
          ),
        },
        series: records.map((r) => ({ day: r.day, score: r.score, ...r.contributors })),
      };
    },
  );

  rangeTool(
    "get_sleep_periods",
    "Detailed sleep periods (per night) over a date range — the key recovery signals to line up against training load. Returns { summary, series }: summary has avg total sleep hours, avg HRV, avg/lowest resting HR, avg efficiency; series has one record per sleep period with stage durations (hours), HR, HRV, breath rate.",
    async (range) => {
      interface SleepPeriod {
        day: string;
        type: string;
        bedtime_start: string;
        bedtime_end: string;
        total_sleep_duration: number | null;
        time_in_bed: number | null;
        efficiency: number | null;
        deep_sleep_duration: number | null;
        light_sleep_duration: number | null;
        rem_sleep_duration: number | null;
        awake_time: number | null;
        average_heart_rate: number | null;
        lowest_heart_rate: number | null;
        average_hrv: number | null;
        average_breath: number | null;
      }
      const records = await client.fetchAll<SleepPeriod>("sleep", range);
      const series = records.map((r) => ({
        day: r.day,
        type: r.type,
        bedtime_start: r.bedtime_start,
        bedtime_end: r.bedtime_end,
        total_sleep_hours: secondsToHours(r.total_sleep_duration),
        time_in_bed_hours: secondsToHours(r.time_in_bed),
        efficiency_pct: r.efficiency,
        deep_sleep_hours: secondsToHours(r.deep_sleep_duration),
        light_sleep_hours: secondsToHours(r.light_sleep_duration),
        rem_sleep_hours: secondsToHours(r.rem_sleep_duration),
        awake_hours: secondsToHours(r.awake_time),
        avg_heart_rate: r.average_heart_rate,
        lowest_heart_rate: r.lowest_heart_rate,
        avg_hrv: r.average_hrv,
        avg_breath_rate: r.average_breath,
      }));
      return {
        range,
        summary: {
          total_sleep_hours: summarizeField(series, (r) => r.total_sleep_hours, {
            trend: true,
            decimals: 2,
          }),
          avg_hrv: summarizeField(series, (r) => r.avg_hrv, { trend: true }),
          lowest_heart_rate: summarizeField(series, (r) => r.lowest_heart_rate, { trend: true }),
          efficiency_pct: summarizeField(series, (r) => r.efficiency_pct),
        },
        series,
      };
    },
  );

  rangeTool(
    "get_daily_activity",
    "Daily activity over a date range. Returns { summary, series }: summary has avg activity score, avg/total steps and calories; series has one record per day with score, steps, active/total calories, MET minutes, and time in activity levels (hours).",
    async (range) => {
      interface DailyActivity {
        day: string;
        score: number | null;
        steps: number;
        active_calories: number;
        total_calories: number;
        average_met_minutes: number;
        high_activity_time: number;
        medium_activity_time: number;
        low_activity_time: number;
        sedentary_time: number;
      }
      const records = await client.fetchAll<DailyActivity>("daily_activity", range);
      return {
        range,
        summary: {
          activity_score: summarizeField(records, (r) => r.score, { trend: true }),
          steps: summarizeField(records, (r) => r.steps, { decimals: 0 }),
          total_steps: sumField(records, (r) => r.steps),
          active_calories: summarizeField(records, (r) => r.active_calories, { decimals: 0 }),
          total_active_calories: sumField(records, (r) => r.active_calories),
        },
        series: records.map((r) => ({
          day: r.day,
          score: r.score,
          steps: r.steps,
          active_calories: r.active_calories,
          total_calories: r.total_calories,
          avg_met_minutes: r.average_met_minutes,
          high_activity_hours: secondsToHours(r.high_activity_time),
          medium_activity_hours: secondsToHours(r.medium_activity_time),
          low_activity_hours: secondsToHours(r.low_activity_time),
          sedentary_hours: secondsToHours(r.sedentary_time),
        })),
      };
    },
  );

  rangeTool(
    "get_daily_readiness",
    "Daily readiness scores over a date range. Returns { summary, series }: summary has avg/min/max/trend of readiness score; series has one record per day with score, temperature deviation, and contributors (hrv_balance, recovery_index, resting_heart_rate, sleep_balance, etc.).",
    async (range) => {
      interface DailyReadiness {
        day: string;
        score: number | null;
        temperature_deviation: number | null;
        contributors: Record<string, number | null>;
      }
      const records = await client.fetchAll<DailyReadiness>("daily_readiness", range);
      return {
        range,
        summary: {
          readiness_score: summarizeField(records, (r) => r.score, { trend: true }),
          temperature_deviation: summarizeField(records, (r) => r.temperature_deviation, {
            decimals: 2,
          }),
        },
        series: records.map((r) => ({
          day: r.day,
          score: r.score,
          temperature_deviation: r.temperature_deviation,
          ...r.contributors,
        })),
      };
    },
  );

  rangeTool(
    "get_daily_stress",
    "Daily stress over a date range. Returns { summary, series }: summary has avg stress-high and recovery-high hours; series has one record per day with stress_high_hours, recovery_high_hours, and day_summary (restored/normal/stressful).",
    async (range) => {
      interface DailyStress {
        day: string;
        stress_high: number | null;
        recovery_high: number | null;
        day_summary: string | null;
      }
      const records = await client.fetchAll<DailyStress>("daily_stress", range);
      const series = records.map((r) => ({
        day: r.day,
        stress_high_hours: secondsToHours(r.stress_high),
        recovery_high_hours: secondsToHours(r.recovery_high),
        day_summary: r.day_summary,
      }));
      return {
        range,
        summary: {
          stress_high_hours: summarizeField(series, (r) => r.stress_high_hours, { decimals: 2 }),
          recovery_high_hours: summarizeField(series, (r) => r.recovery_high_hours, {
            decimals: 2,
          }),
        },
        series,
      };
    },
  );

  rangeTool(
    "get_daily_spo2",
    "Daily blood-oxygen (SpO2) over a date range. Returns { summary, series }: summary has avg SpO2 percentage and avg breathing disturbance index; series has one record per day.",
    async (range) => {
      interface DailySpo2 {
        day: string;
        spo2_percentage: { average: number | null } | null;
        breathing_disturbance_index: number | null;
      }
      const records = await client.fetchAll<DailySpo2>("daily_spo2", range);
      const series = records.map((r) => ({
        day: r.day,
        avg_spo2_pct: r.spo2_percentage?.average ?? null,
        breathing_disturbance_index: r.breathing_disturbance_index,
      }));
      return {
        range,
        summary: {
          avg_spo2_pct: summarizeField(series, (r) => r.avg_spo2_pct),
          breathing_disturbance_index: summarizeField(
            series,
            (r) => r.breathing_disturbance_index,
          ),
        },
        series,
      };
    },
  );

  server.tool(
    "get_heart_rate",
    "Time-series heart rate between two datetimes, bucketed server-side (default 60-minute buckets) to stay compact. Returns { summary, series }: summary has overall avg/min/max bpm; series has avg/min/max bpm per bucket. Sources include awake, rest, sleep, workout.",
    {
      start_datetime: z
        .string()
        .describe("ISO 8601 start, e.g. 2026-06-01T00:00:00+00:00. Defaults to 24h ago."),
      end_datetime: z
        .string()
        .optional()
        .describe("ISO 8601 end. Defaults to now."),
      bucket_minutes: z
        .number()
        .int()
        .min(1)
        .max(1440)
        .optional()
        .describe("Bucket size in minutes (default 60). Use smaller buckets for short windows."),
    },
    async (args) => {
      try {
        const samples = await client.fetchAll<HeartRateSample>("heartrate", {
          start_datetime: args.start_datetime,
          end_datetime: args.end_datetime,
        });
        const series = bucketHeartRate(samples, args.bucket_minutes ?? 60);
        return ok({
          summary: {
            avg_bpm: summarizeField(series, (b) => b.avg_bpm),
            total_samples: samples.length,
            buckets: series.length,
          },
          series,
        });
      } catch (error) {
        return asToolError(error);
      }
    },
  );

  rangeTool(
    "get_workouts",
    "Workouts recorded by Oura over a date range: activity type, intensity, calories, distance (metres), start/end times, source. Useful for cross-checking against other fitness platforms.",
    async (range) => {
      interface Workout {
        day: string;
        activity: string;
        intensity: string;
        label: string | null;
        source: string;
        calories: number | null;
        distance: number | null;
        start_datetime: string;
        end_datetime: string;
      }
      const records = await client.fetchAll<Workout>("workout", range);
      return { range, count: records.length, workouts: records };
    },
  );

  rangeTool(
    "get_sessions",
    "Oura moment/session records (meditation, breathing, naps) over a date range.",
    async (range) => {
      interface Session {
        day: string;
        type: string;
        start_datetime: string;
        end_datetime: string;
        mood: string | null;
      }
      const records = await client.fetchAll<Session>("session", range);
      return { range, count: records.length, sessions: records };
    },
  );

  rangeTool(
    "get_tags",
    "User-entered tags (caffeine, alcohol, illness, etc.) over a date range, from the enhanced_tag endpoint.",
    async (range) => {
      interface EnhancedTag {
        day: string;
        tag_type_code: string | null;
        comment: string | null;
        start_time: string | null;
        end_time: string | null;
      }
      const records = await client.fetchAll<EnhancedTag>("enhanced_tag", range);
      return { range, count: records.length, tags: records };
    },
  );

  rangeTool(
    "get_daily_resilience",
    "Daily resilience over a date range: level (limited/adequate/solid/strong/exceptional) plus sleep_recovery, daytime_recovery, and stress contributors.",
    async (range) => {
      interface DailyResilience {
        day: string;
        level: string | null;
        contributors: Record<string, number | null>;
      }
      const records = await client.fetchAll<DailyResilience>("daily_resilience", range);
      return {
        range,
        series: records.map((r) => ({ day: r.day, level: r.level, ...r.contributors })),
      };
    },
  );

  rangeTool(
    "get_cardiovascular_age",
    "Daily cardiovascular age estimates over a date range. Returns { summary, series }.",
    async (range) => {
      interface CardioAge {
        day: string;
        vascular_age: number | null;
      }
      const records = await client.fetchAll<CardioAge>("daily_cardiovascular_age", range);
      return {
        range,
        summary: { vascular_age: summarizeField(records, (r) => r.vascular_age) },
        series: records,
      };
    },
  );

  rangeTool(
    "get_vo2_max",
    "VO2 max estimates over a date range. Returns { summary, series }.",
    async (range) => {
      interface Vo2Max {
        day: string;
        vo2_max: number | null;
      }
      const records = await client.fetchAll<Vo2Max>("vO2_max", range);
      return {
        range,
        summary: { vo2_max: summarizeField(records, (r) => r.vo2_max) },
        series: records,
      };
    },
  );

  rangeTool(
    "get_health_summary",
    "One row per day across the range combining sleep score, readiness score, avg HRV, resting (lowest) HR, total sleep hours, steps, and calories — plus range-level averages. Designed for joining against training data from other MCPs (e.g. Strava activities by date) to answer questions like 'was my readiness lower after hard ride days?'.",
    async (range) => {
      interface DailySleep {
        day: string;
        score: number | null;
      }
      interface DailyReadiness {
        day: string;
        score: number | null;
      }
      interface SleepPeriod {
        day: string;
        type: string;
        total_sleep_duration: number | null;
        average_hrv: number | null;
        lowest_heart_rate: number | null;
      }
      interface DailyActivity {
        day: string;
        score: number | null;
        steps: number;
        active_calories: number;
      }

      const [sleepDaily, readiness, sleepPeriods, activity] = await Promise.all([
        client.fetchAll<DailySleep>("daily_sleep", range),
        client.fetchAll<DailyReadiness>("daily_readiness", range),
        client.fetchAll<SleepPeriod>("sleep", range),
        client.fetchAll<DailyActivity>("daily_activity", range),
      ]);

      // One sleep period per day: prefer the main long_sleep record.
      const mainSleep = new Map<string, SleepPeriod>();
      for (const period of sleepPeriods) {
        const existing = mainSleep.get(period.day);
        if (!existing || (period.type === "long_sleep" && existing.type !== "long_sleep")) {
          mainSleep.set(period.day, period);
        }
      }

      const series = joinByDay({
        sleep: sleepDaily.map((r) => ({ day: r.day, score: r.score })),
        readiness: readiness.map((r) => ({ day: r.day, score: r.score })),
        night: [...mainSleep.values()].map((r) => ({
          day: r.day,
          total_sleep_hours: secondsToHours(r.total_sleep_duration),
          avg_hrv: r.average_hrv,
          resting_hr: r.lowest_heart_rate,
        })),
        activity: activity.map((r) => ({
          day: r.day,
          score: r.score,
          steps: r.steps,
          active_calories: r.active_calories,
        })),
      });

      return {
        range,
        summary: {
          sleep_score: summarizeField(series, (r) => r.sleep_score as number | null, {
            trend: true,
          }),
          readiness_score: summarizeField(series, (r) => r.readiness_score as number | null, {
            trend: true,
          }),
          avg_hrv: summarizeField(series, (r) => r.night_avg_hrv as number | null, {
            trend: true,
          }),
          resting_hr: summarizeField(series, (r) => r.night_resting_hr as number | null, {
            trend: true,
          }),
          total_sleep_hours: summarizeField(
            series,
            (r) => r.night_total_sleep_hours as number | null,
            { decimals: 2 },
          ),
          steps: summarizeField(series, (r) => r.activity_steps as number | null, {
            decimals: 0,
          }),
        },
        series,
      };
    },
  );
}
