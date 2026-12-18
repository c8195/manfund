// Generated from openapi/health.json by pnpm client:generate. Do not edit.
export function createHealthClient(baseUrl: string, transport: typeof fetch = fetch) {
  async function request(path: string) {
    try {
      const response = await transport(new URL(path, baseUrl), {
        method: 'GET', credentials: 'omit', redirect: 'error', cache: 'no-store',
      });
      const media = response.headers.get('content-type')?.split(';')[0].trim().toLowerCase();
      if (media === 'application/json' && response.headers.get('cache-control') === 'no-store') {
        const body: unknown = await response.json();
        if (body && typeof body === 'object' && 'status' in body && Object.keys(body).length === 1) {
          return { code: response.status, status: body.status };
        }
      }
    } catch {
      // Never forward transport or parsing details to the caller.
    }
    throw new Error('Health request failed');
  }

  return {
    async getLiveness() {
      const { code, status } = await request("/api/v1/health/live");
      if (code === 200 && status === "live") return { code, status } as const;
      throw new Error('Health request failed');
    },
    async getReadiness() {
      const { code, status } = await request("/api/v1/health/ready");
      if (code === 200 && status === "ready") return { code, status } as const;
      if (code === 503 && status === "unavailable") return { code, status } as const;
      throw new Error('Health request failed');
    },
  };
}
