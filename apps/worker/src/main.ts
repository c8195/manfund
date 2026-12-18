import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';

async function bootstrap() {
  const context = await NestFactory.createApplicationContext(AppModule, { logger: false });
  // One-shot startup check until the first local job is defined.
  await context.close();
  console.log('Worker startup check passed');
}
void bootstrap();
