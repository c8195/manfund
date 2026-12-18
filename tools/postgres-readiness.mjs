// Accept a caller-owned pg.Pool. Configure a finite connectionTimeoutMillis
// on that pool: a pending checkout cannot itself be cancelled by AbortSignal.
export function postgresReadiness(pool) {
  let inFlight;

  async function check(signal) {
    const client = await pool.connect();
    if (signal.aborted) {
      client.release(false);
      return false;
    }

    // Destroy a busy connection on timeout. Never return it for reuse.
    const abort = () => {
      inFlight = undefined;
      client.release(true);
    };
    signal.addEventListener('abort', abort, { once: true });
    let ok = false;
    try {
      const result = await client.query('SELECT 1 AS ok');
      ok = Array.isArray(result?.rows) && result.rows.length === 1 && result.rows[0]?.ok === 1;
      return ok && !signal.aborted;
    } finally {
      signal.removeEventListener('abort', abort);
      if (!signal.aborted) client.release(!ok);
    }
  }

  return signal => {
    // Share overlapping probes. Keep at most one outstanding pool checkout.
    if (!inFlight) {
      const current = check(signal).finally(() => {
        if (inFlight === current) inFlight = undefined;
      });
      inFlight = current;
    }
    return inFlight;
  };
}
