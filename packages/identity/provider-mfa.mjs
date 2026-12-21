// Called only after provider signature/issuer/audience/nonce verification.
// Requesting CONFIGURE_TOTP is not proof that enrollment or verification occurred.
export function providerMfa(claims, now=Date.now()) {
  if (typeof claims?.auth_time !== 'number') return null;
  const verifiedAt=claims.auth_time*1000;
  if(!Array.isArray(claims.amr) || !claims.amr.some(method=>method==='otp'||method==='totp') ||
    !Number.isFinite(verifiedAt) || verifiedAt>now || verifiedAt<=now-300000) return null;
  return {amr:['totp'],verifiedAt};
}
