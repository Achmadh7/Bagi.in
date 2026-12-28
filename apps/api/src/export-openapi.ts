import 'reflect-metadata';
import { writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { NestFactory } from '@nestjs/core';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { AppModule } from './app.module.js';

// Provide placeholder env so NestJS DI constructs without live DB access during OpenAPI export.
process.env.DATABASE_URL ??= 'postgresql://placeholder:placeholder@127.0.0.1:6543/postgres';
process.env.SUPABASE_URL ??= 'https://placeholder.supabase.co';
process.env.SUPABASE_SERVICE_ROLE_KEY ??= 'placeholder';

async function exportOpenApi(): Promise<void> {
  const app = await NestFactory.create(AppModule, { logger: false });
  const config = new DocumentBuilder()
    .setTitle('Bagi.in API')
    .setDescription('Kontrak REST API tunggal untuk Web PWA (Next.js) dan Android (Kotlin).')
    .setVersion('0.1.0')
    .addBearerAuth()
    .build();
  const document = SwaggerModule.createDocument(app, config);
  const outPath = resolve(dirname(fileURLToPath(import.meta.url)), '../../../docs/openapi.json');
  writeFileSync(outPath, `${JSON.stringify(document, null, 2)}\n`, 'utf8');
  await app.close();
  console.log(`Exported OpenAPI spec to ${outPath}`);
}

void exportOpenApi();
