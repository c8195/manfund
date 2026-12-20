export async function logoutSessions(
  revoke: () => Promise<boolean>,
  clearCookies: () => Promise<boolean>,
): Promise<boolean> {
  // Revoke the database session before discarding its cookie.
  if (!await revoke()) return false;
  return clearCookies();
}
