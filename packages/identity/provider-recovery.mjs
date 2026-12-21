// Called only after the OIDC ID token signature, audience, issuer and nonce checks.
export function providerRecovery(claims, now = Date.now()) {
  const authenticated = claims?.auth_time;
  return Array.isArray(claims?.amr) && claims.amr.includes('recovery-code')
    && Number.isSafeInteger(authenticated) && authenticated * 1000 <= now
    && authenticated * 1000 >= now - 300000;
}
