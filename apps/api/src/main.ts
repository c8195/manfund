import { startApi } from './bootstrap';

async function bootstrap() {
  const app = await startApi({ port: Number(process.env.PORT || 3001) });
  console.log(await app.getUrl());
}
void bootstrap();
