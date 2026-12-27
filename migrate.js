import { readFile } from 'node:fs/promises';
import pg from 'pg';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const { Pool } = pg;
const root = path.dirname(fileURLToPath(import.meta.url));

if (!process.env.DATABASE_URL) {
  console.log('DATABASE_URL is not configured; skipping database migration.');
} else {
  const pool = new Pool({
    connectionString: process.env.DATABASE_URL,
    ssl: process.env.DATABASE_SSL === 'true' ? { rejectUnauthorized: true } : undefined,
    max: 1,
    connectionTimeoutMillis: 10000
  });
  const client = await pool.connect();
  try {
    const schema = await readFile(path.join(root, 'schema.sql'), 'utf8');
    await client.query('BEGIN');
    await client.query(schema);
    await client.query('COMMIT');
    console.log('Ride Finder Pro database schema is current.');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    console.error('Database migration failed:', error.message);
    process.exitCode = 1;
  } finally {
    client.release();
    await pool.end();
  }
}
