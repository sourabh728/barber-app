import { ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import { existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';

import { AppModule } from './app.module';
import { uploadsRoot } from './common/upload';

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    rawBody: true,
  });
  const configuredOrigins = process.env.CORS_ORIGINS?.split(',')
    .map((origin) => origin.trim())
    .filter(Boolean);
  const allowAllOrigins =
    !configuredOrigins?.length || configuredOrigins.includes('*');

  app.enableCors({
    // Mobile apps do not send Origin; allow all when unset or CORS_ORIGINS=*
    origin: allowAllOrigins ? true : configuredOrigins,
    credentials: true,
  });

  const uploadDir = uploadsRoot();
  if (!existsSync(uploadDir)) {
    mkdirSync(uploadDir, { recursive: true });
  }
  app.useStaticAssets(uploadDir, { prefix: '/uploads' });

  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      transform: true,
    }),
  );

  // Render (and most PaaS) require binding on 0.0.0.0 so the port scanner /
  // health check can reach the process. Listening on localhost alone times out.
  const port = Number(process.env.PORT ?? 3000);
  await app.listen(port, '0.0.0.0');
  console.log(`Listening on 0.0.0.0:${port}`);
}

bootstrap();
