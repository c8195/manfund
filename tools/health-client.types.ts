import { createHealthClient } from '../clients/health.mts';

async function check(client: ReturnType<typeof createHealthClient>) {
  const live: { code: 200; status: 'live' } = await client.getLiveness();
  const result = await client.getReadiness();
  if (result.code === 503) {
    const down: 'unavailable' = result.status;
    return down;
  }
  const up: 'ready' = result.status;
  // @ts-expect-error A ready response must not contain diagnostic fields.
  result.detail;
  return [live, up];
}
