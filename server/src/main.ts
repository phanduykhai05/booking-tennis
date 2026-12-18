import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';

import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import type { NestExpressApplication } from '@nestjs/platform-express';
import compression from 'compression';
import type { NextFunction, Request, Response } from 'express';

import { AppModule } from './app.module';
import { validationPipe } from './common/validation-pipe';

/**
 * Ở production, bản web (Vite build, PWA) được phục vụ cùng origin với API nên không cần
 * Caddy/nginx và cũng không phát sinh CORS. Ở máy dev thư mục này không tồn tại nên
 * middleware bị bỏ qua và chỉ API chạy.
 */
function serveWebBuild(app: NestExpressApplication, config: ConfigService) {
  const webRoot = resolve(
    config.get<string>('WEB_ROOT') ?? join(process.cwd(), '..', 'web'),
  );

  if (!existsSync(webRoot)) return;

  app.useStaticAssets(webRoot, {
    // File trong /assets/ có hash trong tên (đổi nội dung là đổi tên) nên cache cả năm.
    // index.html, sw.js, manifest giữ mặc định (luôn hỏi lại) để bản mới lên là khách thấy ngay.
    setHeaders: (res: Response, filePath: string) => {
      if (filePath.replaceAll('\\', '/').includes('/assets/')) {
        res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
      }
    },
  });

  // SPA: mọi trang (/bookings, /product/abc…) đều trả index.html để react-router tự dựng,
  // trang "không tìm thấy" do client hiển thị. Không nuốt /api và file tĩnh thiếu (ảnh, js).
  app.use((req: Request, res: Response, next: NextFunction) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') return next();
    if (req.path.startsWith('/api') || !req.accepts('html')) return next();
    res.sendFile('index.html', { root: webRoot });
  });
}

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule);
  const config = app.get(ConfigService);

  // Nén gzip/br cho JSON và file tĩnh: JS 204 KB còn khoảng 65 KB. Đặt trước static để file cũng được nén.
  app.use(compression());
  app.setGlobalPrefix('api');
  app.enableCors({
    credentials: true,
    origin: (
      config.get<string>('CORS_ORIGIN') ?? 'http://localhost:8081'
    ).split(','),
  });
  app.useGlobalPipes(validationPipe);

  const swaggerConfig = new DocumentBuilder()
    .setTitle('TennisHub API')
    .setDescription(
      'API đặt sân TennisHub, dùng chung cho client và khu vực quản trị.',
    )
    .setVersion('1.0.0')
    .addBearerAuth()
    .build();

  SwaggerModule.setup(
    'api/docs',
    app,
    SwaggerModule.createDocument(app, swaggerConfig),
  );

  serveWebBuild(app, config);

  await app.listen(config.get<number>('PORT') ?? 4000);
}

void bootstrap();
