# Internal mTLS, Network Isolation & Outbound Egress Controls (`#81`, `#83`, `#88`)

## 1. Opt-In Mutual TLS (mTLS) for Node Services (`#83`)

`packages/platform/mtls.mjs` provides `loadMtlsConfig(env)` and `createMtlsServerOptions(env)` for internal service-to-service APIs and admin gateway upstreams:

- **Disabled by default locally:** When `MTLS_ENABLED` is unset or `false`/`0`, `loadMtlsConfig` returns `{ enabled: false }` so loopback local development remains friction-free.
- **Fail-closed when enabled:** Setting `MTLS_ENABLED=1` (or `true`) requires valid PEM materials via:
  - `MTLS_CERT_PATH` (or `MTLS_CERT_PEM`)
  - `MTLS_KEY_PATH` (or `MTLS_KEY_PEM`)
  - `MTLS_CA_PATH` (or `MTLS_CA_PEM`)
  Missing, unreadable, or malformed PEM inputs throw immediately (`MTLS_CONFIG_INCOMPLETE`, `MTLS_MATERIAL_LOAD_FAILED`, `INVALID_MTLS_PEM_MATERIAL`).
- **Strict TLS 1.3 profile:** Enabled listeners enforce `minVersion: 'TLSv1.3'`, `maxVersion: 'TLSv1.3'`, `requestCert: true`, and `rejectUnauthorized: true`.

### Example Node.js Server Wiring

```js
import https from 'node:https';
import { createMtlsServerOptions } from '../packages/platform/mtls.mjs';

const tlsOptions = createMtlsServerOptions(process.env);
if (tlsOptions) {
  https.createServer(tlsOptions, requestHandler).listen(8443, '127.0.0.1');
}
```

### Caddy Edge & Upstream mTLS Integration

1. **Client-to-Caddy (Admin Origin):** On the dedicated admin origin block in `infra/caddy/Caddyfile`, configure `tls { client_auth { mode require_and_verify trusted_ca_cert_file /etc/manfund/pki/admin-ca.crt } }` together with trusted IP allowlisting.
2. **Caddy-to-Upstream Node API:** Configure Caddy `reverse_proxy` `transport http { tls tls_client_auth /etc/manfund/pki/caddy-client.crt /etc/manfund/pki/caddy-client.key tls_trusted_ca_certs /etc/manfund/pki/internal-ca.crt }` so Node APIs running with `createMtlsServerOptions()` only accept authenticated gateway connections.

---

## 2. Outbound Egress Allowlist & SSRF Protection (`#81`, `#88`)

All non-storage outbound HTTP requests from application services must pass through `packages/platform/egress.mjs`:

- **`validateOutboundEgressUrl(url, { allowedHosts, allowHttp })`:**
  - Enforces `https:` by default (`allowHttp` defaults to `false`).
  - Rejects bidi control characters, malformed URLs, non-HTTP(S) schemes, and embedded `user:pass@` credentials.
  - Rejects all private, loopback, link-local (`169.254.169.254`), CGNAT (`100.64.0.0/10`), ULA (`fc00::/7`), `.local`/`.internal`, and alternate decimal/hex/octal/IPv4-mapped IPv6 targets via `isPrivateOrReservedHost` and `inspectDiscoverySafeLink` (`packages/platform/safelink.mjs`).
  - Fails closed when `allowedHosts` is empty or the hostname does not match an explicit allowlisted domain (or strict `*.domain.tld` pattern).
- **`createEgressFetch({ allowedHosts, timeoutMs, fetchImpl })`:**
  - Validates every request URL before invoking `fetchImpl`.
  - Forces `redirect: 'error'` so 3xx responses cannot bounce into internal metadata or RFC1918 addresses.
  - Enforces a bounded `AbortSignal.timeout(5000)` default.

### Object Storage Endpoint Boundary (`packages/uploads/object-storage.mjs`)

`validateObjectStorageEndpoint(endpoint, env)` enforces SSRF safety on S3/R2 endpoints:

- **`staging` / `live` (`MANFUND_MODE` or `MANFUND_ENV`):** Strictly requires `https:` and rejects **all** `isPrivateOrReservedHost` hosts (including `127.0.0.1`, `localhost`, `floci`, `[::1]`, RFC1918, link-local, CGNAT, ULA, and numeric/hex/octal encodings).
- **Local / synthetic mode:** Allows **only** the explicit local development hosts (`127.0.0.1`, `localhost`, `floci`, `[::1]`, `::1`), rejecting all other private/reserved hosts (such as `169.254.169.254`, `10.0.0.1`, `192.168.1.1`, `2130706433`, `0x7f000001`) even over `https://`.

---

## 3. Container & Compose Network Isolation (`#88`)

`docker-compose.local-services.yml` defines two networks:

1. **`manfund_local_edge` (bridge):** Used in local development for loopback-bound services (`127.0.0.1:1025`, `127.0.0.1:8025`, `127.0.0.1:18080`, `127.0.0.1:3310`) so developer tooling remains reachable on localhost.
2. **`manfund_internal` (`internal: true`):** Air-gapped bridge network with no default internet route.

### Production / Staging Network Topology

- **Internal-only tier (`manfund_internal`, `internal: true`):** PostgreSQL 19, Redis/valkey (if any), background workers, and internal ClamAV attach **only** to `manfund_internal` (zero direct internet egress).
- **Gateway / Egress tier (`manfund_edge` + `manfund_internal`):** Only Caddy (reverse proxy) and an explicit egress proxy (enforcing DNS/IP allowlisting for Cloudflare Turnstile `challenges.cloudflare.com`, Cloudflare R2 `*.r2.cloudflarestorage.com`, and configured Keycloak OIDC issuer) bridge external traffic.
- **Host firewall:** Drop egress from application containers to cloud instance metadata (`169.254.169.254/32` and `fd00:ec2::254/128`) at the host/CNI layer as defense in depth.
