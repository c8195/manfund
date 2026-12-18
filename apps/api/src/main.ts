import { NestFactory } from '@nestjs/core';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { AppModule } from './app.module';

async function bootstrap() {
  const { healthHandler } = await import('../../../tools/health.mjs');
  const health = healthHandler();
  const app = await NestFactory.create(AppModule, { logger: false });
  app.use((req: IncomingMessage, res: ServerResponse, next: () => void) => {
    if (req.url?.startsWith('/api/v1/health/')) return health(req, res);
    next();
  });
  await app.listen(Number(process.env.PORT ?? 3001), '127.0.0.1');
  console.log(await app.getUrl());
}
void bootstrap();
