/** Suppress responses from an older refresh or a session cleared in the meantime. */
export function createRefreshGuard() {
  let generation = 0;
  return {
    begin: () => ++generation,
    invalidate: () => { generation++; },
    isCurrent: request => request === generation,
  };
}
