# External Services Setup Guide — Click-by-Click (Local First, Zero Secrets in Git)

Every credential goes into **`.env.local`** (git-ignored) or your hosting provider's secret manager. **Never commit secrets, real phone numbers, or real emails to Git.**

Start by copying the template:
```powershell
Copy-Item .env.example .env.local
```

---

## 1. Start the Local Loopback Stack (Mailpit + Keycloak + Optional ClamAV)

No live accounts or payment cards needed for local development.

```powershell
# Mailpit (SMTP capture) + Keycloak 26.8.3 (OIDC issuer)
docker compose -f docker-compose.local-services.yml up -d

# Optional: include ClamAV virus scanner (requires 3-4 GB RAM allocated to Docker Desktop)
docker compose -f docker-compose.local-services.yml --profile clamav up -d
```

Local URLs (bound strictly to `127.0.0.1`):
- **Mailpit Web Inbox:** `http://127.0.0.1:8025` (captures all `@example.invalid` emails sent via SMTP `127.0.0.1:1025`)
- **Keycloak Admin Console:** `http://127.0.0.1:18080` (realm `manfund` auto-imported from [manfund-realm.json](file:///c:/manfund/infra/keycloak/manfund-realm.json))
- **ClamAV TCP Daemon:** `127.0.0.1:3310` (official `zINSTREAM` protocol via [clamd-client.mjs](file:///c:/manfund/packages/uploads/clamd-client.mjs))

To verify Mailpit capture in one disposable command:
```powershell
$env:WRITE_EVIDENCE = '1'
node tools/mailpit-trial.mjs
```

---

## 2. Google OAuth & Social Login via Keycloak `26.8.3` (`R01`, `MF-002`, `MF-004`)

### A. Create Google OAuth Credentials (Click by Click)
1. Open [Google Cloud Console](https://console.cloud.google.com/) and create/select your project (e.g. `manfund-dev`).
2. Go to **APIs & Services → OAuth consent screen**:
   - Choose **External** → enter App Name (`MAN-FUND`), Support Email, and Developer Contact Email.
   - Add scopes: `openid`, `email`, `profile` only.
   - Under **Test users**, add your own Google email while in Testing mode.
3. Go to **APIs & Services → Credentials → + Create Credentials → OAuth client ID**:
   - Application type: **Web application**
   - Name: `MAN-FUND Keycloak Local`
   - **Authorized redirect URIs** (add exact URL):
     - Local: `http://127.0.0.1:18080/realms/manfund/broker/google/endpoint`
     - Production later: `https://auth.yourdomain.com/realms/manfund/broker/google/endpoint`
4. Copy the generated **Client ID** and **Client Secret** into your untracked `.env.local`:
   ```env
   GOOGLE_CLIENT_ID=<paste-client-id>
   GOOGLE_CLIENT_SECRET=<paste-client-secret>
   GOOGLE_IDP_ENABLED=true
   ```

### B. Enable Google in Keycloak Admin Console
1. Open `http://127.0.0.1:18080` and sign in using your `KC_BOOTSTRAP_ADMIN_USERNAME` / `KC_BOOTSTRAP_ADMIN_PASSWORD`.
2. Switch realm dropdown (top-left) from `master` to **`manfund`**.
3. Go to **Identity providers → Google** (pre-scaffolded in [manfund-realm.json](file:///c:/manfund/infra/keycloak/manfund-realm.json) with `enabled: false`).
4. Paste `Client ID` & `Client Secret` (or restart Keycloak fresh with `--import-realm` and env vars set).
5. Keep **Trust Email = OFF** (`MF-002`: matching display emails never auto-merge portfolios — account linking always requires proof of both identities).
6. Toggle **Enabled = ON** and click **Save**.
7. *(Optional other social logins:)* Click **Add provider** → choose GitHub / Apple / Microsoft → paste its redirect URI (`.../broker/<alias>/endpoint`).

### C. Enable TOTP / WebAuthn MFA for Elevated Staff & Officers (`MF-004`)
1. In Keycloak realm `manfund`, go to **Authentication → Policies → OTP Policy** (defaults: `TOTP`, `SHA-256`, `6 digits`, `30s`).
2. Go to **Authentication → Flows → browser** → set **Conditional OTP** (or create a dedicated elevated flow for officer roles).
3. Under **WebAuthn Policy**, enable Passkeys/Security Keys for admin accounts.

---

## 3. Real Email Verification SMTP (`R37` Mailpit → Resend / Postmark / SES)

Local testing uses [smtp-transport.mjs](file:///c:/manfund/packages/identity/smtp-transport.mjs) in `SANDBOX` mode (loopback Mailpit only, strictly rejects non-`@example.invalid` recipients).

For production later:
1. Create an account on **Resend**, **Postmark**, or **Amazon SES**.
2. Add your sending domain (e.g. `mail.yourdomain.com`) and copy the **SPF**, **DKIM**, and **DMARC** DNS records into **Cloudflare DNS**.
3. Create an SMTP API key (sending-only permission).
4. Set in your production secret manager (never Git):
   ```env
   MAIL_MODE=LIVE
   SMTP_HOST=smtp.resend.com
   SMTP_PORT=465
   SMTP_USER=resend
   SMTP_PASS=<paste-api-key>
   SMTP_FROM=no-reply@mail.yourdomain.com
   ```

---

## 4. Real Mobile OTP Generator (`MF-003` — Indian TRAI DLT + MSG91 / Twilio / AWS SNS)

For local development keep `SMS_MODE=SANDBOX` (accepts `+91000000XXXX` only, zero cost, zero live calls).

For real Indian `+91` SMS later:
1. Register your legal entity on a **TRAI DLT portal** (Jio TrueConnect / Airtel DLT / Vilpower / BSNL) to receive your **Entity ID** (`SMS_DLT_ENTITY_ID`).
2. Register a 6-letter **Sender Header** (e.g. `MNFUND`) and an **OTP SMS Template** (e.g. `Your MAN-FUND verification code is {#var#}. Valid for 5 minutes. Do not share.`).
3. Create an account on **MSG91**, **Twilio**, or **AWS SNS** and link your approved DLT Entity ID + Template ID.
4. Store keys only in production secrets (`SMS_MODE=MSG91|TWILIO|SNS`, `MSG91_AUTH_KEY`, `MSG91_TEMPLATE_ID`, `SMS_DLT_ENTITY_ID`, `SMS_SENDER_ID`). Note: [sms-transport.mjs](file:///c:/manfund/packages/identity/sms-transport.mjs) intentionally blocks live calls until you deploy the provider adapter after DLT approval.

---

## 5. Cloudflare (HTTPS, DNS, WAF, Tunnel & R2 Private Storage — `MF-130`)

### A. Domain, HTTPS & Local Tunnel Testing
1. Open [Cloudflare Dashboard](https://dash.cloudflare.com/) → **Add a site** → update your registrar nameservers.
2. Go to **SSL/TLS → Overview** → select **Full (strict)**.
3. To test real HTTPS + `Secure` `HttpOnly` cookies on your laptop without opening router ports:
   - Go to **Zero Trust → Networks → Tunnels → Create a tunnel (`cloudflared`)**.
   - Map `app.yourdomain.com` → `http://127.0.0.1:3000` and `auth.yourdomain.com` → `http://127.0.0.1:18080`.
   - Enable **WAF / Rate Limiting** rules on `/api/proxy/auth/*` and `/api/upload`.

### B. R2 Private Buckets (Strictly Separate Quarantine & Derivatives)
1. Go to **R2 Object Storage → Create bucket**:
   - Create **`manfund-quarantine-private`** (keep **Public Access: DISABLED** — never expose raw uploads!).
   - Create **`manfund-derivatives-private`** (keep **Public Access: DISABLED** — serve only via short-lived signed URLs after ClamAV `CLEAN` + `sharp` metadata strip).
2. Go to **R2 → Manage R2 API Tokens → Create API token**:
   - Permissions: **Object Read & Write** scoped strictly to those two buckets (never Global Admin!).
3. Copy Account ID, Access Key ID, and Secret Access Key into your untracked `.env.local` / secret manager:
   ```env
   R2_ACCOUNT_ID=<account-id>
   R2_ACCESS_KEY_ID=<access-key>
   R2_SECRET_ACCESS_KEY=<secret-key>
   R2_QUARANTINE_BUCKET=manfund-quarantine-private
   R2_DERIVATIVES_BUCKET=manfund-derivatives-private
   R2_UPLOAD_TTL_SECONDS=300
   R2_DOWNLOAD_TTL_SECONDS=900
   ```
   [r2-config.mjs](file:///c:/manfund/packages/uploads/r2-config.mjs) rejects equal bucket names and upload TTLs longer than 300 seconds.
4. On each bucket → **Settings → CORS Policy**, allow only your exact app origin (`https://app.yourdomain.com`), method `PUT`, and header `Content-Type`.

---

## 6. ClamAV (`R19`) + `sharp@0.35.6` (`R18`) Quarantine Pipeline

1. Start ClamAV with `docker compose -f docker-compose.local-services.yml --profile clamav up -d`.
2. Wait until `docker logs manfund-clamav` reports `socket found, clamd started` (first signature download can take 1–3 minutes; Docker needs **3–4 GB RAM**).
3. Test connectivity from Node.js using [clamd-client.mjs](file:///c:/manfund/packages/uploads/clamd-client.mjs) (`CLAMD_HOST=127.0.0.1`, `CLAMD_PORT=3310`):
   - Returns `{ verdict: 'CLEAN' }` only on exact `stream: OK`.
   - Returns `{ verdict: 'INFECTED', signature }` on `FOUND`.
   - **Always fails closed to `{ verdict: 'PENDING_SCAN' }`** when `clamd` is offline, timed out, or updating signatures.
4. Only after `CLEAN`, pass bytes to [normalize-image.mjs](file:///c:/manfund/packages/uploads/normalize-image.mjs) (`sharp@0.35.6`) to strip EXIF/XMP/IPTC metadata and write to `R2_DERIVATIVES_BUCKET`.
