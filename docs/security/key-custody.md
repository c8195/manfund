# Key Custody, Rotation & TLS Policy (`MF-127`)

- **Local / Synthetic:** Ephemeral 256-bit AES-GCM keys generated in memory per test run. Zero key material committed to Git or `.env.example`.
- **Transport (TLS):** All exposed endpoints require TLS 1.2+ (1.3 preferred). Local development binds strictly to loopback `127.0.0.1` only.
- **At-rest envelope:** `packages/platform/crypto-envelope.mjs` produces `{ keyId, alg: 'aes-256-gcm', iv, tag, ciphertext }` using random 96-bit IVs and 128-bit auth tags.
- **Rotation:** Register the new active key under a new `keyId` while keeping prior decryption keys active in the key ring until all backups/records are re-wrapped or expired.
- **Wrong-key behavior:** Fails closed with a generic decryption error without returning partial plaintext or key material.
- **Live environments (out of scope locally):** External KMS/HSM custody, automated rotation cadence, and backup key separation require separate approval before B09.
