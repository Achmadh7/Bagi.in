import 'reflect-metadata';
import express from 'express';
import { ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { ExpressAdapter } from '@nestjs/platform-express';
import { AppModule } from '../src/app.module.js';
import { buildCorsOptions } from '../src/common/cors.js';
import { GlobalExceptionFilter } from '../src/common/http-exception.filter.js';

const server = express();
let initPromise: Promise<void> | null = null;

async function bootstrapServer(): Promise<void> {
  const app = await NestFactory.create(AppModule, new ExpressAdapter(server), {
    logger: ['error', 'warn'],
  });
  app.enableCors(buildCorsOptions());
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );
  app.useGlobalFilters(new GlobalExceptionFilter());
  await app.init();
}

export default async function handler(req: express.Request, res: express.Response): Promise<void> {
  if (!initPromise) {
    initPromise = bootstrapServer();
  }
  await initPromise;
  server(req, res);
}
