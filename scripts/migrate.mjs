import { readFile } from 'node:fs/promises'
import { Client } from 'pg'

const connectionString = process.env.DATABASE_URL_UNPOOLED

if (!connectionString) {
  throw new Error('DATABASE_URL_UNPOOLED is required. Run neon env pull --file .env.local --service postgres first.')
}

const client = new Client({ connectionString, application_name: 'matrix-college-migrations' })
await client.connect()

try {
  await client.query(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version text PRIMARY KEY,
      applied_at timestamptz NOT NULL DEFAULT now()
    )
  `)

  for (const version of ['0001_initial', '0002_campaign_call_limit']) {
    const result = await client.query('SELECT 1 FROM schema_migrations WHERE version = $1', [version])
    if (result.rowCount !== 0) {
      console.log(`Database migration ${version} is already applied.`)
      continue
    }
    const migration = await readFile(new URL(`../db/migrations/${version}.sql`, import.meta.url), 'utf8')
    await client.query('BEGIN')
    try {
      await client.query(migration)
      await client.query('INSERT INTO schema_migrations (version) VALUES ($1)', [version])
      await client.query('COMMIT')
      console.log(`Applied database migration ${version}.`)
    } catch (error) {
      await client.query('ROLLBACK')
      throw error
    }
  }

  await client.query('SELECT id FROM students LIMIT 0')
  await client.query('SELECT id FROM campaigns LIMIT 0')
  await client.query('SELECT id FROM call_records LIMIT 0')
  console.log('Neon schema verification succeeded.')
} finally {
  await client.end()
}
