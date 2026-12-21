# Local reviewer login and authenticator setup

This is a fictional local testing account with project-review permission, not a Keycloak administrator or a production administrator. It cannot approve its own projects. No universal admin password is shipped.

## Create the reviewer and get the password

1. In the terminal running the saved local application, press **Ctrl+C**. The saved database remains on disk. Do not stop an older disposable instance containing needed data before exporting it.
2. Open PowerShell and run:

   ```powershell
   cd C:\manfund
   .\tools\setup-local-reviewer.ps1
   ```

3. Save the generated password privately. The command prints **Username: local-reviewer** and a generated password once. It does not write the password to the repository, evidence files or local assignment JSON. Existing passwords remain unchanged unless you explicitly use `-ResetPassword`.
4. Start the application:

   ```powershell
   .\tools\studio.ps1
   ```

5. Open `http://127.0.0.1:3000/login`, sign out of an existing account if needed, and click **Sign in with Keycloak**.
6. Enter username **local-reviewer** and the generated password.
7. Keycloak asks you to configure an authenticator. Scan its QR code with your authenticator app, enter the generated six-digit code and save. Keep the secret in the provider and your authenticator; do not paste it into this repository or chat.
8. In MAN-FUND, open **Security → Verify MFA**. Reauthenticate with the same account and a fresh authenticator code.
9. Confirm **MFA verified for this session**, then select **Open review workspace**. You can approve another account's project after checking its evidence. The review screen also has **Set up or verify MFA**.

MFA lasts at most five minutes and is tied to the app session that completed the provider flow. Select **Verify MFA** again after expiry. **Set up authenticator** opens the provider's enrollment workflow; simply returning from that screen does not prove MFA occurred.

The local assignment expires after eight hours. Running the explicit setup command again renews it. To reset only this local reviewer's password, stop the saved launcher and run:

```powershell
.\tools\setup-local-reviewer.ps1 -ResetPassword
```

This does not reset a lost authenticator. That recovery remains a provider administrator operation.

## Local Mailpit SMTP & 2FA recovery codes

If Keycloak displays **"Failed to send email, please try again later."** during `VERIFY_EMAIL` or **Forgot password**, wire the local `manfund` realm to your running `manfund-mailpit` container (zero real emails sent):

```powershell
node tools/configure-local-keycloak-smtp.mjs
```

- Opens zero secrets and writes none to disk.
- Sets realm SMTP to `host.docker.internal:1025` (SSL/StartTLS/auth off). View captured verification and reset emails at **`http://127.0.0.1:8025`**.
- Enables Keycloak 26's native **Recovery Authentication Code Form** (`ALTERNATIVE` in browser conditional 2FA flows) and `CONFIGURE_RECOVERY_AUTHN_CODES` so users can generate one-time backup codes in the Keycloak Account Console.
- Note: **Google-federated accounts** manage their password and Google 2-Step Verification directly at Google — Keycloak password reset only applies to local Keycloak-password accounts (such as `local-reviewer`).

## What the setup command changes

It uses the existing `manfund-keycloak` container at loopback port 18080, configures a copied browser flow for the `manfund-web` client with the provider's AMR mapper, and creates the dedicated local reviewer. It does not print or change the provider administrator password or enable Google.

The saved local database must be stopped. An explicit schema upgrade takes a complete sibling backup, applies additive migration 0021 and the saved launcher's currently configured forward migrations, and preserves existing records without rerunning seeds. Concurrent B06 work in this checkout adds migrations 0022–0023; those remain that work's responsibility. Its fictional reviewer fixture has synthetic contact/age eligibility and a test profile, so it can directly access the workspace. No real person's verification or consent is inferred. A private server-side assignment maps only that exact local provider subject to timed project-review permission. Ordinary users cannot assign themselves permission through an HTTP request.

If you only need the schema upgrade and do not want to create a reviewer or password, use `.\tools\setup-local-reviewer.ps1 -UpgradeOnly` after stopping the saved launcher. This mode does not contact Keycloak.

The nonsecret local assignment record is `%LOCALAPPDATA%\MAN-FUND\local-reviewer.json`. The password is held by Keycloak. Authenticator secrets stay in Keycloak; the application stores only the verified method, session binding and expiry. Existing users and projects are preserved. No B06 feature is implemented by this setup.

If setup stops after creating the provider identity but before completing the database upgrade, preserve the database and resolve the error. Use `-ResetPassword` on a later retry if the generated password was never shown. Do not remove the database manifest or reset the database to bypass an error.

## Verification commands

Use the pinned Node/PostgreSQL/Python environment from the existing local scripts. The focused database checks are:

```powershell
node --test tools/reviewer-mfa.test.mjs tools/oidc-flow.test.mjs db/provider-mfa.integration.mjs db/local-reviewer-upgrade.integration.mjs
```

The provider browser test uses a separate cached Keycloak container, synthetic credentials held in memory, a dedicated test realm, a disposable PostgreSQL database and loopback browser URLs:

```powershell
node --test db/reviewer-mfa.integration.mjs
```

No external identity provider is contacted or downloaded. Real Google and production-provider acceptance are separate checks.

References: [Keycloak application-initiated actions](https://www.keycloak.org/docs/26.7.3/server_admin/#con-aia_server_administration_guide), [Keycloak 26.8.3 AMR mapper](https://github.com/keycloak/keycloak/blob/26.8.3/services/src/main/java/org/keycloak/protocol/oidc/mappers/AmrProtocolMapper.java), and [authentication execution references](https://github.com/keycloak/keycloak/blob/26.8.3/services/src/main/java/org/keycloak/protocol/oidc/utils/AmrUtils.java). Requesting OTP enrollment alone is not treated as proof of verification.
