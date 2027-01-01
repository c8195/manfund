# Edge Gateway, Trusted Proxy & WAF Architecture (`infra/caddy/Caddyfile`)

## 1. Overview & Threat Model

MAN-FUND terminates public TLS at **Caddy v2** (`infra/caddy/Caddyfile`) and forwards sanitized `X-Forwarded-For`, `X-Forwarded-Proto`, and `X-Forwarded-Host` headers to the Next.js web BFF (`web:3000`), NestJS API (`api:3001`), and Realtime gateway (`realtime:3002`) via Docker Compose service DNS names (overrideable with `MANFUND_WEB_UPSTREAM`, `MANFUND_API_UPSTREAM`, `MANFUND_REALTIME_UPSTREAM` for non-container runs).

Defense-in-depth is enforced both at the edge gateway and inside application code (`packages/platform/http-middleware.mjs`, `apps/web/proxy.ts`, `apps/web/app/api/proxy/[...path]/route.ts`, `apps/api/src/bootstrap.ts`):

| Control | Edge Gateway (`Caddyfile`) | Application Layer (`http-middleware.mjs` / Next.js) |
|---|---|---|
| **Auto-HTTPS & HSTS** | ACME automatic HTTPS + `Strict-Transport-Security: max-age=31536000; includeSubDomains` | `applyHstsHeader()` emits HSTS only when `isTrustedHttpsRequest()` or `MANFUND_ENABLE_HSTS=1` |
| **Compression** | `encode zstd gzip` (stock `caddy:2-alpine` built-in encoders; `br` requires custom `xcaddy` build) | Opt-in Brotli (`br`) on allowlisted public non-Vault/non-PII GETs only (`sendPublicCacheableResponse`) |
| **Trusted Proxy Headers** | `trusted_proxies static ...`, overwrites `X-Forwarded-Proto`/`Host` | `isTrustedProxyPeer()` verifies `req.socket.remoteAddress` against `TRUSTED_PROXY_CIDRS` (or `TRUST_PROXY=1`/`MANFUND_TRUSTED_REVERSE_PROXY=1` on `NextRequest` without `.socket`) |
| **IPv6 `/64` Rate-Limit Grouping** | `key {http.request.remote.host.cidr_64}` edge rate-limit profile | `maskIpv6To64()` / `maskIpForRateLimit()` normalizes IPv6 addresses to `/64` before PostgreSQL `mf_governance.check_rate_limit` |
| **Slowloris & Body Caps** | `read_body 10s`, `read_header 5s`, `write 30s`, `idle 60s`, `max_header_size 16KB`, `max_size 10MB` | `readBoundedProxyBody()`, `drainOversizedBody()`, `/api/csp-report` 16 KiB raw stream cap |
| **Telemetry & Admin Isolation** | Public `/metrics` -> `403`; reviewed exact method+path exceptions for `GET /api/{v1,proxy}/governance/transparency` and `POST /api/{v1,proxy}/governance/whistleblower/{report,lookup}`; all other public `/admin*`, `/api/{v1,proxy}/governance*`, and `/api/{v1,proxy}/pilot*` -> `403`; dedicated `admin` virtual host with `remote_ip` allowlist, bounded body caps, `GET`-only `/metrics`, + optional mTLS | `authorizeMetricsRequest()` fails closed in `staging`/`live` without valid `METRICS_BEARER_TOKEN`; local mode allows strict loopback only |

## 2. Trusted-Proxy Configuration

### Node.js API & Realtime Services
Set `TRUSTED_PROXY_CIDRS` to the exact loopback or private VPC CIDR of Caddy (for example, `127.0.0.1/32,::1/128` or `10.20.0.0/24`).
- `extractClientIp(req)` walks `X-Forwarded-For` **right-to-left** and stops at the first IP outside `TRUSTED_PROXY_CIDRS` **only** when `req.socket.remoteAddress` itself matches `TRUSTED_PROXY_CIDRS`.
- If `TRUSTED_PROXY_CIDRS` is unset, `extractClientIp` ignores `X-Forwarded-For` and returns `req.socket.remoteAddress`.

### Next.js Web BFF (`NextRequest` without `req.socket`)
Web `NextRequest` objects do not expose `req.socket.remoteAddress`.
- Never infer proxy trust from a missing socket!
- `isTrustedProxyPeer(req)` returns `true` for a `NextRequest` **only** when `TRUST_PROXY=1` or `MANFUND_TRUSTED_REVERSE_PROXY=1` is explicitly set in the runtime environment.
- When unset, `x-forwarded-proto: https` and `x-forwarded-host` are ignored by `isTrustedHttpsRequest()` and `resolveTrustedRequestOrigin()`.

## 3. Separate Admin-Origin Access Gateway

Administrative and governance surfaces (`/admin/*`, `/api/v1/governance/*`, `/api/v1/pilot/*`, `/metrics`) are isolated onto a dedicated admin origin (`{$MANFUND_ADMIN_HOST:admin.localhost}`):
1. On the public origin (`{$MANFUND_PUBLIC_HOST}`), only exact method+path pairs required by `apps/web/app/transparency/page.tsx` are forwarded (`GET /api/{v1,proxy}/governance/transparency`, `POST /api/{v1,proxy}/governance/whistleblower/report`, and `POST /api/{v1,proxy}/governance/whistleblower/lookup`); `/metrics*`, `/admin*`, all other `/api/{v1,proxy}/governance*` routes (including queue reads and administrative decisions), and all `/api/{v1,proxy}/pilot*` routes immediately return `403`.
2. On the admin origin, `remote_ip` restricts access to **space-separated** `MANFUND_ADMIN_ALLOWLIST_CIDRS` (VPN / bastion / loopback CIDRs — do not use commas in Caddyfile CIDR lists) and supports mTLS `client_auth { mode require_and_verify }` via `MANFUND_ADMIN_CLIENT_CA_FILE`. `MANFUND_TRUSTED_PROXY_CIDRS` also uses space-separated CIDRs, and Caddy's native `reverse_proxy` `X-Forwarded-For` handling is preserved (no manual overwrite with `{http.request.remote.host}`) so trusted proxy chains remain intact while untrusted peers are stripped.
3. Upstream API still enforces `METRICS_BEARER_TOKEN`, DB-backed `admin_capability`, fresh MFA step-up, and PostgreSQL RLS. When running `api`/`realtime` behind Caddy in Docker, configure `TRUSTED_PROXY_CIDRS` to the internal bridge subnet so `extractClientIp()` trusts Caddy's `X-Forwarded-For` hop.

## 4. Coraza OWASP CRS WAF Profile

For hardened staging/live edge deployments built with `caddy-coraza`:
1. Enable `order coraza_waf first` in the global options block of `infra/caddy/Caddyfile`.
2. Uncomment the `coraza_waf` block in the public server block to load OWASP Core Rule Set (`@coraza.conf-recommended`, `@crs-setup.conf.example`, `@owasp_crs/*.conf`) with `SecRuleEngine On`.
3. Keep `SecRequestBodyLimit` aligned with Caddy `request_body { max_size 7MB }` for `/api/proxy/media/uploads/chunk` (`application/octet-stream` binary chunks) and `10MB` default, or bypass body inspection only on authenticated signed chunk upload routes if streaming binary chunks trigger false-positive rule matches.
4. Route WAF anomaly audit logs to the centralized JSON log pipeline with authorization/cookie/token header redaction enabled (`SecAuditLogRelevantStatus "^(?:5|4(?!04))"`).

## 5. CSP Reporting & HSTS

- `apps/web/proxy.ts` and `apps/web/next.config.mjs` attach `Reporting-Endpoints: csp-endpoint="/api/csp-report"` and `report-to csp-endpoint; report-uri /api/csp-report`.
- `apps/web/app/api/csp-report/route.ts` enforces a 16 KiB raw stream cap before `JSON.parse` (`413` on overflow), validates both `application/csp-report` and `application/reports+json` via `CspReportSchema`, strips query strings/fragments/credentials from all URIs, logs sanitized structured violations, and returns `204`.
- `Strict-Transport-Security: max-age=31536000; includeSubDomains` is emitted by Caddy on HTTPS and conditionally by `apps/web/proxy.ts` when `isTrustedHttpsRequest()` or `MANFUND_ENABLE_HSTS=1`.
