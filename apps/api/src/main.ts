import { NestFactory } from '@nestjs/core';
import { BadRequestException, Injectable, PipeTransform } from '@nestjs/common';
import { AppModule } from './app.module';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';

@Injectable()
class SafeBodyPipe implements PipeTransform {
  transform(value: unknown) {
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      const obj = value as Record<string, unknown>;
      if (Object.prototype.hasOwnProperty.call(obj, '__proto__') || Object.prototype.hasOwnProperty.call(obj, 'constructor')) {
        throw new BadRequestException('Invalid request payload keys.');
      }
    }
    return value;
  }
}

async function bootstrap() {
  const authSecret = process.env['AUTH_SECRET'];
  if (!authSecret || authSecret.trim().length < 32) {
    throw new Error('CRITICAL: AUTH_SECRET environment variable must be set and at least 32 characters long.');
  }

  const app = await NestFactory.create(AppModule);

  app.use(helmet());
  app.use(cookieParser());
  app.useGlobalPipes(new SafeBodyPipe());

  app.setGlobalPrefix('api/v1');

  app.enableCors({
    origin: process.env['NEXT_PUBLIC_APP_URL'] ?? 'http://localhost:3000',
    credentials: true,
  });

  const port = process.env['PORT'] ?? 4000;
  await app.listen(port);
  console.log(`🚀 HomeSeva ERP Backend running on: http://localhost:${port}/api/v1`);
}

bootstrap();
