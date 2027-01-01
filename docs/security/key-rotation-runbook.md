# Key Rotation & Envelope Encryption Runbook (`#82`, `#113`, `MF-127`)

## 1. Overview

MAN-FUND encrypts sensitive at-rest secrets and fields using AES-256-GCM authenticated envelopes (`packages/platform/crypto-envelope.mjs`) with explicit `keyId` versioning, 96-bit random IVs, 128-bit authentication tags, and domain-specific Additional Authenticated Data (AAD). Searchable lookups over encrypted fields use domain-separated HMAC-SHA256 blind indexes (`computeBlindIndex`).

In `staging` and `live` modes (`MANFUND_MODE` or `MANFUND_ENV` set to `staging` or `live`), `KeyRing.fromEnv()` fails closed when no keys are configured or when `MANFUND_ENVELOPE_KEY_ACTIVE_ID` does not resolve to a loaded 256-bit key.

---

## 2. KMS-Compatible Environment Key Versioning

Keys are injected from a KMS / secret manager (never committed to Git) using either versioned variables or a JSON ring:

- **Versioned env vars (recommended for rolling deploys):**
  - `MANFUND_ENVELOPE_KEY_V1="base64:<32-byte-key>"` (or `hex:<64-hex-chars>`)
  - `MANFUND_ENVELOPE_KEY_V2="base64:<32-byte-key>"`
  - `MANFUND_ENVELOPE_KEY_ACTIVE_ID="V2"`
- **JSON ring alternative:**
  - `MANFUND_ENVELOPE_KEY_RING_JSON='{"v1":"base64:<...>","v2":"base64:<...>"}'`
  - `MANFUND_ENVELOPE_KEY_ACTIVE_ID="v2"`

Custom prefixes (for example `MANFUND_WEBHOOK_KEY`) are supported via `KeyRing.fromEnv(env, { prefix: 'MANFUND_WEBHOOK_KEY', requireConfigured: true })`.

---

## 3. Zero-Downtime Dual-Key Rotation Procedure

Always perform rotations in **four ordered phases** so rolling restarts never break decryption of in-flight or persisted records:

### Phase 1 — Stage the New Key (Decrypt-Ready)
1. Provision a new 256-bit key `V(N+1)` in your KMS / secret store.
2. Deploy `MANFUND_ENVELOPE_KEY_V(N+1)` alongside `MANFUND_ENVELOPE_KEY_VN` while keeping `MANFUND_ENVELOPE_KEY_ACTIVE_ID=VN`.
3. Verify all API and worker replicas have restarted and loaded `V(N+1)` into their `KeyRing` (`ring.hasKey('V(N+1)') === true`).

### Phase 2 — Cut Over Active Encryption Key
1. Update `MANFUND_ENVELOPE_KEY_ACTIVE_ID=V(N+1)` across API and worker instances.
2. Perform a rolling restart. New writes now produce envelopes tagged `keyId: "V(N+1)"`, while `VN` remains in the ring for reads.

### Phase 3 — Batch Re-Encryption (`reencryptBatch`)
1. Run a bounded background re-encryption job in batches (for example 200–500 rows per transaction) using `reencryptBatch(keyRing, rows, { getEnvelope, getAad, onUpdate })`.
2. `reencryptBatch` skips records already encrypted under `keyRing.activeKeyId`, verifies original AAD during decryption, and re-wraps older envelopes with a fresh random IV under `V(N+1)`.
3. Verify zero rows remain with `envelope->>'keyId' <> 'V(N+1)'`.

### Phase 4 — Retire Old Key
1. Remove `MANFUND_ENVELOPE_KEY_VN` from runtime secrets after confirming zero remaining records and backups require `VN` (or archive `VN` offline under restricted KMS custody for point-in-time database restores).
2. Record the rotation timestamp, old/new `keyId`, and batch verification count in the operational audit log.

---

## 4. Blind Index Key Rotation (`computeBlindIndex`)

- Blind indexes are computed with `computeBlindIndex(value, { key, context, lengthBytes })` using HMAC-SHA256 with `context\0value` domain separation.
- Rotating a blind-index key requires a dual-column or staged backfill window (compute `index_v2` alongside `index_v1`, backfill existing rows, switch queries to `index_v2`, then drop `index_v1`).
- Never reuse an AES-GCM envelope encryption key as an HMAC blind-index key.

---

## 5. Emergency Compromise Response

1. Immediately provision a fresh active key `V(N+1)` and set `MANFUND_ENVELOPE_KEY_ACTIVE_ID=V(N+1)`.
2. Run `reencryptBatch` across all affected tables to completion.
3. Rotate any dependent application secrets (webhook HMAC secrets, OIDC cookie signing secrets, `/metrics` bearer tokens) and revoke active refresh-token families / sessions where credential exposure is suspected.
4. Remove the compromised key from runtime environments and verify audit chain integrity with `node tools/verify-audit-chain.mjs --pg`.
