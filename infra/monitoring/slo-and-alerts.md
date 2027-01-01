# MAN-FUND SLOs, Error Budgets & Alerting

Aligned to the 264-page **MAN-FUND Engineering Master** pilot targets (`100` -> `300` synthetic accounts, `10`/`20`/`30` concurrent sessions):

| Indicator (SLI) | Target (SLO) | Error Budget | Alert Rule |
|---|---|---|---|
| API Availability | `99.5%` / 30d | `0.5%` (`~3.6h` / 30d) | `ManfundApiDown` (`for: 1m`) |
| 5xx Error Rate | `< 1.0%` | `1.0%` rolling 5m | `ManfundErrorBudgetFastBurn` (`for: 5m`) |
| Read Latency (p95) | `< 500 ms` | Warm in-region | `ManfundReadLatencyP95High` (`for: 10m`) |
| Write Latency (p95) | `< 800 ms` | Warm in-region | `ManfundWriteLatencyP95High` (`for: 10m`) |
| Closed Governance Gates | `0` (`ADR-012`, federation) | Zero tolerance | `ManfundClosedGateUnexpectedlyEnabled` |

## Telemetry Stack
- **Traces (`R59`):** `packages/platform/telemetry.mjs` parses/generates W3C `traceparent` headers and exports redacted OTLP/HTTP JSON spans when `OTEL_EXPORTER_OTLP_ENDPOINT` is configured (SSRF-checked via `validateEgressUrl`).
- **Metrics:** Authenticated `GET /metrics` exposes `manfund_http_requests_total`, `manfund_http_server_errors_total`, `manfund_http_read_p95_ms`, `manfund_http_write_p95_ms`, and `manfund_http_request_duration_seconds_{bucket,sum,count}` with low-cardinality route normalization (`:id`, `:num`, `:token`).
- **Error Tracking (`#45`):** `packages/platform/error-tracking.mjs` speaks the GlitchTip/Sentry envelope protocol (MIT self-hosted GlitchTip; avoids Sentry server FSL `R16`). When `GLITCHTIP_DSN` is unset, redacted events land in an in-process ring buffer with zero external network calls.
- **Uptime Alerts:** Load `infra/monitoring/prometheus-alerts.yml` into Prometheus/Alertmanager or mirror `/api/v1/health/live` and `/api/v1/health/ready` in Uptime Kuma.
