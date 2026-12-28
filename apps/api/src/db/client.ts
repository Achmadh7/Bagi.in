import postgres from 'postgres';
import { drizzle, PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import * as schema from './schema.js';

export type Database = PostgresJsDatabase<typeof schema>;

let cachedClient: postgres.Sql | null = null;
let cachedDb: Database | null = null;

export function getDb(databaseUrl?: string): Database {
  if (cachedDb) return cachedDb;
  const url = databaseUrl ?? process.env.DATABASE_URL;
  if (!url) {
    throw new Error('DATABASE_URL environment variable is required');
  }
  const isProd = process.env.NODE_ENV === 'production';
  // prepare: false is required for Supabase Supavisor Transaction Mode (port 6543).
  cachedClient = postgres(url, {
    prepare: false,
    max: isProd ? 1 : 5,
    idle_timeout: 5,
    connect_timeout: 10,
  });
  cachedDb = drizzle(cachedClient, { schema });
  return cachedDb;
}

export const DB_TOKEN = Symbol('DRIZZLE_DB');
