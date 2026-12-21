# Authentication and MFA

Keycloak owns passwords, enrollment, OTP challenges and provider sessions. Local setup configures a dedicated realm client flow and OTP AMR mapping. This work used a disposable realm with a loopback redirect and PKCE S256. It does not establish how the owner's saved realm is configured. No shared administrator password is provided. See [local enrollment](../local-reviewer-login.md).

MAN-FUND starts a code transaction with state, nonce, verifier, purpose and optional allowlisted return screen. The callback obtains provider discovery and keys, checks the ID token signature, issuer, audience, authorized party, subject, nonce and numeric expiration, then sends verified data to the loopback bridge. Server account stage takes precedence. Only a ready account resumes a known screen. Resource APIs must recheck the new account. There is no replay of pending POST requests. Arbitrary query values are discarded. The application does not maintain a provider refresh-token store.

| State | Owner and transition |
|---|---|
| UNAUTHENTICATED | Protected entry redirects to login. Cookie presence alone never authorizes data. |
| AUTHENTICATING | Keycloak login or account selection. Signed transaction expires after ten minutes. |
| EMAIL_VERIFICATION_REQUIRED | Saved NEEDS_EMAIL_VERIFY leads to the signup email screen. |
| PROFILE_INCOMPLETE | Phone, consent, onboarding and profile stages use the saved server state. |
| MFA_ENROLLMENT_REQUIRED | Keycloak CONFIGURE_TOTP or required action. Returning from setup alone grants nothing. |
| MFA_CHALLENGE_REQUIRED | Provider prompts for authenticator code. Wrong code must stay at the provider. |
| AUTHENTICATED | Active external identity, application session and account epoch required. |
| STEP_UP_REQUIRED | Use Security to reauthenticate. Bind purpose, originating session and subject. Only a fresh provider OTP assertion can elevate that session. Reviewer capability remains separate. |
| SESSION_REFRESHING | Account snapshot is re-read. No provider refresh rotation implemented. |
| SESSION_EXPIRED | Deny protected operations and require reauthentication. Multi-tab recovery remains open. |
| ACCOUNT_RESTRICTED | Lifecycle and epoch checks close access. |
| AUTHENTICATION_FAILED | Invalid state or claim, unavailable issuer, mismatched subject or failed bridge cannot set a new authenticated app session. |

Logout uses application device revocation and a separate same-origin cookie-clearing endpoint. It now clears the pending transaction too and supplies the provider logout URL. Provider-side logout completion, parallel callbacks, channel binding to a still-live pre-step-up session, lost authenticator and recovery-code lifecycle require further tests. A signed transaction cookie is not an independent one-time server ledger. No local substitute for provider MFA or recovery was added.
