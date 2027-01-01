import { startApi } from './bootstrap';

async function bootstrap() {
  const app = await startApi();
  console.log(await app.getUrl());
}
void bootstrap();
