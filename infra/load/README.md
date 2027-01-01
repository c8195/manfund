# Pilot SLO Load Testing (`grafana/k6`)

Runs against a **disposable local or staging instance only** (never against production or `local-db`):

```powershell
k6 run -e MANFUND_BASE_URL=http://127.0.0.1:3001 infra/load/k6-pilot-slo.js
```

Enforces the 264-page PDF pilot SLO thresholds:
- Error rate `< 1%`
- Read latency `p(95) < 500ms`
- Write latency `p(95) < 800ms`
- Ramp profile: `10` -> `20` -> `30` concurrent virtual users.
