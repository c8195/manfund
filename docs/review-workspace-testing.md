# Test the review workspace locally

For manual login, password generation and authenticator setup, follow [Local reviewer login](local-reviewer-login.md). The automated test below does not provision your application account.

Reviewers are users with an assigned, active review permission and current MFA. No global administrator role or Studio Vault is required. Project owners submit projects; an independent permitted user reviews them. A reviewer cannot approve their own project. An account without permission correctly receives an access explanation.

1. Open Windows PowerShell.
2. Run `Set-Location C:\manfund`.
3. Run `.\tools\test-reviews.ps1`.
4. Look for `Permission-based reviewer browser PASS 1280`, `Permission-based reviewer browser PASS 375`, and `tests 1`, `pass 1`, `fail 0`.

To watch the same automated synthetic flow, run `.\tools\test-reviews.ps1 -ShowBrowser`. The headed option has not been separately verified. The default headless test passed locally.

The script uses the installed pinned Node runtime, pnpm, PostgreSQL and Python/Playwright. It builds the applications, starts loopback-only services and an isolated disposable database, then cleans up the test services/database. No downloads, live providers or permanent account credentials are needed. It does not grant permissions to your actual account or change your existing application database.

The test covers a user without permission, an independent user with permission and current MFA, approval and withdrawal, self-review rejection, required evidence, recovery after a permission error, unauthenticated redirects, and desktop/mobile layouts.

In the running local application, choose **Projects → Review workspace** or open `/reviews`. Craft and reel reviews are at `/reviews/profile`. Existing `/admin/review` and `/admin/profile` URLs remain available for compatibility. Permission assignment is still a trusted operation; the application does not allow users to grant themselves review authority.
