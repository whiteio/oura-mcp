# oura-mcp

MCP server for [Oura Ring](https://ouraring.com) data, built on the [Oura API v2](https://cloud.ouraring.com/v2/docs).

Every metric tool is **range-first**: pass a `start_date`/`end_date` and get back `{ summary, series }` — computed averages/min/max/trends over the range plus one compact record per day. Pagination is followed automatically, so a single call returns the full range.

Designed to pair with fitness MCPs (e.g. a Strava MCP): the `get_health_summary` tool returns one row per day of sleep score, readiness, HRV, resting HR, steps, and calories, ready to join against training data by date — *"was my readiness lower after hard ride days?"*

## Setup

### 1. Get an Oura personal access token

Create one at [cloud.ouraring.com/personal-access-tokens](https://cloud.ouraring.com/personal-access-tokens). No OAuth app registration needed — a personal token gives access to your own data.

### 2. Add the server to Claude Code

```bash
claude mcp add oura -e OURA_PERSONAL_ACCESS_TOKEN=<your-token> -- npx -y github:whiteio/oura-mcp
```

Replace `<your-token>` with the token from step 1. Then restart Claude Code (or run `/mcp`) and the `oura` server will be connected.

<details>
<summary>Other MCP clients (Claude Desktop, etc.)</summary>

```json
{
  "mcpServers": {
    "oura": {
      "command": "npx",
      "args": ["-y", "github:whiteio/oura-mcp"],
      "env": {
        "OURA_PERSONAL_ACCESS_TOKEN": "<your-token>"
      }
    }
  }
}
```

</details>

Requires Node.js ≥ 18.

## Tools

All date-range tools accept optional `start_date` / `end_date` (`YYYY-MM-DD`, defaulting to the last 7 days) and return `{ summary, series }`.

| Tool | Returns |
|------|---------|
| `get_health_summary` | **The cross-referencing tool** — one row per day: sleep score, readiness score, avg HRV, resting HR, sleep hours, steps, calories + range averages and trends |
| `get_daily_sleep` | Sleep scores + contributor breakdown (deep, REM, efficiency…) |
| `get_sleep_periods` | Per-night detail: stage durations, efficiency, avg/lowest HR, HRV, breath rate |
| `get_daily_activity` | Steps, calories, activity score, time in activity levels |
| `get_daily_readiness` | Readiness scores + contributors (HRV balance, recovery index…) |
| `get_daily_stress` | Daily stress/recovery hours and day summary |
| `get_daily_spo2` | Blood oxygen averages and breathing disturbance index |
| `get_heart_rate` | Time-series HR between two datetimes, bucketed server-side (default 1h buckets, configurable via `bucket_minutes`) |
| `get_workouts` | Workouts recorded by Oura (type, intensity, calories, distance) |
| `get_sessions` | Moment/session records (meditation, breathing, naps) |
| `get_tags` | User-entered tags (caffeine, alcohol, illness…) |
| `get_daily_resilience` | Resilience level + contributors |
| `get_cardiovascular_age` | Cardiovascular age estimates |
| `get_vo2_max` | VO2 max estimates |
| `get_personal_info` | Age, weight, height, biological sex |
| `get_ring_configuration` | Ring hardware/firmware details |

## Security

- Your token is supplied **only** via the `OURA_PERSONAL_ACCESS_TOKEN` environment variable at install time — it is never stored in this repository or written to disk by the server.
- The server is read-only: it only performs GET requests against the Oura API.
- Treat your personal access token like a password; you can revoke it at any time from the Oura cloud dashboard.

## Development

```bash
npm install   # installs deps and builds via prepare
npm run build # rebuild after changes
OURA_PERSONAL_ACCESS_TOKEN=<your-token> node dist/index.js
```

## License

MIT
