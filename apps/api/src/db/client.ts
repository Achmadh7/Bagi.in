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
  // prepare: false and fetch_types: false avoid startup/prepared-statement issues on Supavisor (:6543).
  // Use max: 5 on Fluid Compute so concurrent requests do not deadlock behind one socket.
  cachedClient = postgres(url, {
    prepare: false,
    fetch_types: false,
    ssl: isProd ? 'require' : undefined,
    max: 5,
    idle_timeout: 20,
    connect_timeout: 10,
    max_lifetime: 60 * 5,
    keep_alive: 30,
  });
  cachedDb = drizzle(cachedClient, { schema });
  return cachedDb;
}

export const DB_TOKEN = Symbol('DRIZZLE_DB');
