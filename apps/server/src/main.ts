import 'reflect-metadata';
import * as path from 'path';
import * as fs from 'fs';
import { Logger, ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from './app.module';

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, { rawBody: true }); // rawBody: FR-1.4
  app.setGlobalPrefix('api');
  app.enableCors({ origin: true, credentials: true });
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
  app.set('trust proxy', 1);

  // Serve the built web app (apps/web/dist) as SPA when present.
  const webDist = process.env.WEB_DIST ?? path.resolve(__dirname, '../../web/dist');
  if (fs.existsSync(path.join(webDist, 'index.html'))) {
    app.useStaticAssets(webDist, { index: false });
    // Public privacy policy for the Meta app (static HTML so crawlers read it without JavaScript).
    const privacy = path.join(webDist, 'privacy.html');
    app.getHttpAdapter().getInstance().get(/^\/privacy\/?$/, (_req: unknown, res: { sendFile: (p: string) => void }) => res.sendFile(privacy));
    app.getHttpAdapter().getInstance().get(/^\/(?!api\/|socket\.io\/).*/, (_req: unknown, res: { sendFile: (p: string) => void }) =>
      res.sendFile(path.join(webDist, 'index.html')));
  }

  const port = Number(process.env.PORT ?? 3000);
  await app.listen(port, '0.0.0.0');
  Logger.log(`Inbox server listening on :${port}`, 'Bootstrap');
}
bootstrap();
