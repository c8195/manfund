# Returning users, saved profiles and account switching

The returning-user repair is part of B05. It does not open B06 or change project/reviewer permissions.

## Run the isolated regression

1. Open Windows PowerShell.
2. Run `Set-Location C:\manfund`.
3. Run `.\tools\test-returning-users.ps1`.
4. Expect `Returning/new account browser PASS 1280` and `Returning/new account browser PASS 375`, followed by zero failed tests.

This builds the three applications and tests a disposable copy of the saved-database lifecycle. It verifies the same issuer/subject reuses the same account after a full database shutdown/reopen, including an expired previous assertion, saved handle/profile/craft/languages, owner isolation, revoked-session denial, database-read failure/recovery, correct routing, provider authorization parameters and logout cookies. Browser provider logout navigation is intercepted; no provider is contacted. Test data is removed after the test. Your running application database is untouched.

## Normal local development

`pnpm local` and `.\tools\studio.ps1` now retain their development database under `%LOCALAPPDATA%\MAN-FUND\local-db`. `MANFUND_LOCAL_DATA` can select a different new directory when using the Node launcher. Database files stay outside Git. The startup log prints the selected data path. `--check` and `--studio-check` continue to use temporary disposable databases.

The first launch initializes the database. Subsequent launches reuse it without rerunning seeds or migrations. If the setup fingerprint, migration files or saved manifest do not match, startup refuses to modify the directory. Preserve that data and review a forward migration. Do not remove the manifest or data directory to bypass this check. Concurrent launchers are rejected.

An older, already-running disposable instance is not automatically imported. If it contains data you need, preserve/export it before stopping its launcher; the old launcher removes its own temporary database on shutdown. This repair cannot recover records that an earlier disposable run already deleted. The currently running user server was not stopped or migrated by this repair.

## Check the account flow

1. Use the updated local launcher with saved development data.
2. Sign in with an account that has already completed verified contacts, consent, handle and profile. It should land at `/`, with the normal workspace navigation.
3. Reload, sign out, and sign in with the same identity. The profile should remain saved and onboarding should not repeat. Opening `/onboarding` should return to `/`; `/profile/edit` remains available when you deliberately choose Profile.
4. Sign in with a different identity. It must receive its own saved state and cannot inherit the previous person's profile. A genuinely new account completes verification and resumes only its unfinished setup steps.
5. Sign out of a provider session. The application first revokes its database session and clears its cookies, then navigates to Keycloak's logout endpoint. Confirm logout if the provider asks.
6. Choose Google again. The request asks for account selection (`prompt=select_account`) and fresh authentication (`max_age=0`). Keycloak sign-in asks for fresh login (`prompt=login`). You can choose another identity instead of silently reusing the old app session.

Live Google account-picker behavior and the running realm's broker settings are **NOT RUN / BLOCKED** under the no-live-provider constraint. A Keycloak Google-provider `prompt` override can replace the client prompt; its configuration must permit `select_account`. No provider configuration or credentials were changed. Do not claim a real-provider acceptance PASS from mocked protocol tests.

Sources checked: [Google OpenID Connect parameters](https://developers.google.com/identity/openid-connect/openid-connect#authenticationuriparameters) and [Keycloak 26.8.3 prompt forwarding](https://github.com/keycloak/keycloak/blob/26.8.3/services/src/main/java/org/keycloak/broker/oidc/AbstractOAuth2IdentityProvider.java). The application requests account selection according to Google's documented parameter; Keycloak's source shows its configured prompt takes precedence over the client prompt.
