import { verifyToken } from '@clerk/backend'
import pg from 'pg'

const { Pool } = pg
const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.DATABASE_URL ? { rejectUnauthorized: false } : undefined,
})

function send(res, status, body) {
  res.setHeader('Content-Type', 'application/json')
  return res.status(status).send(JSON.stringify(body))
}

async function authenticate(req, res) {
  const authorization = req.headers.authorization
  if (!authorization?.startsWith('Bearer ')) {
    send(res, 401, { error: 'Authentication required.' })
    return null
  }
  if (!process.env.CLERK_SECRET_KEY) {
    send(res, 503, { error: 'CLERK_SECRET_KEY is not configured.' })
    return null
  }
  try {
    await verifyToken(authorization.slice(7), { secretKey: process.env.CLERK_SECRET_KEY })
    return true
  } catch {
    send(res, 401, { error: 'Invalid or expired Clerk session.' })
    return null
  }
}

function formatDate(value) {
  if (!value) return '—'
  return new Date(value).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })
}

function toDuration(seconds) {
  if (seconds === null || seconds === undefined) return '0:00'
  const minutes = Math.floor(Number(seconds) / 60)
  const remaining = Number(seconds) % 60
  return `${minutes}:${String(remaining).padStart(2, '0')}`
}

export default async function handler(req, res) {
  if (!await authenticate(req, res)) return

  let path = '/'
  try {
    const url = new URL(req.url ?? '/', 'http://localhost')
    path = url.pathname
  } catch {
    const parts = Array.isArray(req.query.path) ? req.query.path : [req.query.path].filter(Boolean)
    path = parts.length ? `/${parts.join('/')}` : '/'
  }
  if (path !== '/' && !path.startsWith('/api/')) {
    const parts = Array.isArray(req.query.path) ? req.query.path : [req.query.path].filter(Boolean)
    path = parts.length ? `/${parts.join('/')}` : path
  }

  try {
    if (req.method === 'POST' && path === '/api/migrate') {
      await pool.query(`
        CREATE TABLE IF NOT EXISTS schema_migrations (
          version text PRIMARY KEY,
          applied_at timestamptz NOT NULL DEFAULT now()
        );
        CREATE TABLE IF NOT EXISTS students (
          id uuid PRIMARY KEY,
          name text NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 160),
          phone text NOT NULL,
          phone_normalized char(10) NOT NULL UNIQUE,
          class_name text NOT NULL DEFAULT '',
          parent_name text NOT NULL DEFAULT '',
          source_list text NOT NULL,
          call_status text NOT NULL DEFAULT 'Not called',
          interest text NOT NULL DEFAULT 'Undetermined',
          strength text NOT NULL DEFAULT '—',
          last_call_at timestamptz,
          attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
          summary text NOT NULL DEFAULT '',
          questions jsonb NOT NULL DEFAULT '[]'::jsonb,
          concerns jsonb NOT NULL DEFAULT '[]'::jsonb,
          callback text,
          follow_up_reason text,
          follow_up_status text NOT NULL DEFAULT 'Open',
          opted_out boolean NOT NULL DEFAULT false,
          created_at timestamptz NOT NULL DEFAULT now(),
          updated_at timestamptz NOT NULL DEFAULT now()
        );
        CREATE TABLE IF NOT EXISTS student_uploads (
          id uuid PRIMARY KEY,
          file_name text NOT NULL,
          total_count integer NOT NULL DEFAULT 0,
          imported_count integer NOT NULL DEFAULT 0,
          skipped_count integer NOT NULL DEFAULT 0,
          created_by text NOT NULL,
          created_at timestamptz NOT NULL DEFAULT now()
        );
        CREATE TABLE IF NOT EXISTS campaigns (
          id uuid PRIMARY KEY,
          name text NOT NULL,
          list_name text NOT NULL,
          status text NOT NULL DEFAULT 'Draft',
          total integer NOT NULL DEFAULT 0,
          retries integer NOT NULL DEFAULT 2,
          created_by text NOT NULL,
          call_limit integer NOT NULL DEFAULT 300,
          created_at timestamptz NOT NULL DEFAULT now(),
          UNIQUE (name, list_name)
        );
        CREATE TABLE IF NOT EXISTS call_records (
          id uuid PRIMARY KEY,
          student_id uuid NOT NULL REFERENCES students(id) ON DELETE CASCADE,
          campaign_id uuid REFERENCES campaigns(id) ON DELETE SET NULL,
          attempt_number integer NOT NULL,
          called_at timestamptz NOT NULL,
          duration_seconds integer,
          outcome text NOT NULL,
          summary text NOT NULL DEFAULT '',
          transcript text,
          recording_key text,
          created_at timestamptz NOT NULL DEFAULT now()
        );
        CREATE INDEX IF NOT EXISTS students_source_list_idx ON students(source_list);
        CREATE INDEX IF NOT EXISTS students_interest_idx ON students(interest);
        CREATE INDEX IF NOT EXISTS student_uploads_created_at_idx ON student_uploads(created_at DESC);
        CREATE INDEX IF NOT EXISTS campaigns_created_at_idx ON campaigns(created_at DESC);
        CREATE INDEX IF NOT EXISTS call_records_student_called_at_idx ON call_records(student_id, called_at DESC);
      `)
      return send(res, 200, { migrated: true })
    }

    if (req.method === 'GET' && path === '/api/dashboard') {
      const [students, campaigns, uploads] = await Promise.all([
        pool.query(`
          SELECT s.id::text AS id, s.name, s.phone, s.class_name AS "className",
                 s.parent_name AS parent, s.source_list AS "sourceList",
                 s.call_status AS "callStatus", s.interest, s.strength,
                 s.last_call_at AS "lastCall", s.attempts, s.summary,
                 s.questions, s.concerns, s.callback,
                 s.follow_up_reason AS "followUpReason",
                 s.follow_up_status AS "followUpStatus",
                 COALESCE(json_agg(json_build_object(
                   'id', c.id::text, 'date', c.called_at,
                   'durationSeconds', c.duration_seconds, 'outcome', c.outcome,
                   'summary', c.summary, 'transcript', c.transcript
                 ) ORDER BY c.called_at DESC) FILTER (WHERE c.id IS NOT NULL), '[]'::json) AS calls
          FROM students s
          LEFT JOIN call_records c ON c.student_id = s.id
          GROUP BY s.id
          ORDER BY s.created_at DESC
        `),
        pool.query(`
          SELECT id::text AS id, name, list_name AS list, status, total, retries,
                 call_limit AS "callLimit"
          FROM campaigns ORDER BY created_at DESC
        `),
        pool.query(`
          SELECT file_name AS file, created_at AS date, imported_count AS count
          FROM student_uploads ORDER BY created_at DESC LIMIT 20
        `),
      ])

      const mappedStudents = students.rows.map((row) => {
        const calls = (row.calls ?? []).map((call) => ({
          id: call.id,
          date: formatDate(call.date),
          duration: toDuration(call.durationSeconds),
          outcome: call.outcome,
          summary: call.summary,
          transcript: call.transcript ?? undefined,
        }))
        return {
          id: row.id,
          name: row.name,
          phone: row.phone,
          className: row.className ?? '',
          parent: row.parent ?? '',
          sourceList: row.sourceList,
          callStatus: row.callStatus,
          interest: row.interest,
          strength: row.strength,
          lastCall: row.lastCall ? formatDate(row.lastCall) : '—',
          attempts: row.attempts,
          summary: row.summary ?? '',
          questions: row.questions ?? [],
          concerns: row.concerns ?? [],
          callback: row.callback ?? undefined,
          followUpReason: row.followUpReason ?? undefined,
          followUpStatus: row.followUpStatus,
          calls,
        }
      })
      const mappedUploads = uploads.rows.map((row) => ({
        file: row.file,
        date: formatDate(row.date),
        count: row.count,
        status: row.count > 0 ? 'Imported' : 'No new records',
      }))
      return send(res, 200, { students: mappedStudents, campaigns: campaigns.rows, uploads: mappedUploads })
    }

    if (req.method === 'POST' && path === '/api/import/map-columns') {
      const headers = Array.isArray(req.body?.headers) ? req.body.headers : []
      const lower = headers.map((header) => [header, String(header).toLowerCase()])
      const find = (terms) => lower.find(([, value]) => terms.some((term) => value.includes(term)))?.[0] ?? ''
      return send(res, 200, {
        name: find(['student name', 'name']),
        phone: find(['mobile no', 'mobile', 'phone', 'contact']),
        className: find(['class name', 'class', 'course', 'grade']),
        parent: find(['parent name', 'parent', 'guardian', 'father', 'mother']),
      })
    }

    if (req.method === 'POST' && path === '/api/students/import') {
      const fileName = typeof req.body?.fileName === 'string' ? req.body.fileName.trim().slice(0, 255) : ''
      const rows = Array.isArray(req.body?.rows) ? req.body.rows.slice(0, 5000) : []
      if (!fileName || !rows.length) return send(res, 400, { error: 'A file name and student rows are required.' })

      const client = await pool.connect()
      try {
        await client.query('BEGIN')
        let imported = 0
        const inserted = []
        const seen = new Set()
        for (const row of rows) {
          const name = typeof row.name === 'string' ? row.name.trim().slice(0, 160) : ''
          const digits = String(row.phone ?? '').replace(/\D/g, '').slice(-10)
          if (!name || !/^[6-9]\d{9}$/.test(digits) || seen.has(digits)) continue
          seen.add(digits)
          const result = await client.query(`
            INSERT INTO students (id, name, phone, phone_normalized, class_name, parent_name, source_list)
            VALUES (gen_random_uuid(), $1, $2, $3, $4, $5, $6)
            ON CONFLICT (phone_normalized) DO NOTHING
            RETURNING id::text AS id
          `, [name, `+91 ${digits.slice(0, 5)} ${digits.slice(5)}`, digits,
            typeof row.className === 'string' ? row.className.slice(0, 160) : '',
            typeof row.parentName === 'string' ? row.parentName.slice(0, 160) : '',
            fileName])
          if (result.rows[0]) {
            imported++
            inserted.push(result.rows[0].id)
          }
        }
        await client.query(`
          INSERT INTO student_uploads (id, file_name, total_count, imported_count, skipped_count, created_by)
          VALUES (gen_random_uuid(), $1, $2, $3, $4, $5)
        `, [fileName, rows.length, imported, rows.length - imported, 'clerk'])
        await client.query('COMMIT')

        const dashboard = imported
          ? await pool.query(`
              SELECT id::text AS id, name, phone, class_name AS "className",
                     parent_name AS parent, source_list AS "sourceList",
                     call_status AS "callStatus", interest, strength,
                     last_call_at AS "lastCall", attempts, summary,
                     questions, concerns, callback,
                     follow_up_reason AS "followUpReason",
                     follow_up_status AS "followUpStatus"
              FROM students WHERE id::text = ANY($1::text[])
            `, [inserted])
          : { rows: [] }
        const students = dashboard.rows.map((row) => ({
          id: row.id, name: row.name, phone: row.phone,
          className: row.className ?? '', parent: row.parent ?? '', sourceList: row.sourceList,
          callStatus: row.callStatus, interest: row.interest, strength: row.strength,
          lastCall: row.lastCall ? formatDate(row.lastCall) : '—', attempts: row.attempts,
          summary: row.summary ?? '', questions: row.questions ?? [], concerns: row.concerns ?? [],
          callback: row.callback ?? undefined, followUpReason: row.followUpReason ?? undefined,
          followUpStatus: row.followUpStatus, calls: [],
        }))
        return send(res, 201, {
          students,
          upload: { file: fileName, date: new Date().toLocaleDateString('en-IN'), count: imported, status: imported ? 'Imported' : 'No new records' },
          imported,
          skipped: rows.length - imported,
        })
      } catch (error) {
        await client.query('ROLLBACK')
        throw error
      } finally {
        client.release()
      }
    }

    if (req.method === 'POST' && path === '/api/campaigns') {
      const body = req.body ?? {}
      const name = String(body.name ?? '').trim()
      const list = String(body.list ?? '').trim()
      const retries = Number(body.retries)
      const callLimit = Number(body.callLimit)
      if (!name || !list || !Number.isInteger(retries) || !Number.isInteger(callLimit)) {
        return send(res, 400, { error: 'Provide campaign name, list, retries and call limit.' })
      }
      const eligible = await pool.query(`
        SELECT count(*)::int AS total FROM students WHERE source_list = $1 AND opted_out = false
      `, [list])
      const total = eligible.rows[0]?.total ?? 0
      if (!total || callLimit > total) return send(res, 400, { error: 'That list has no eligible students or call limit is too high.' })
      const created = await pool.query(`
        INSERT INTO campaigns (id, name, list_name, status, total, retries, call_limit, created_by)
        VALUES (gen_random_uuid(), $1, $2, 'Draft', $3, $4, $5, 'clerk')
        ON CONFLICT (name, list_name) DO NOTHING
        RETURNING id::text AS id, name, list_name AS list, status, total, retries, call_limit AS "callLimit"
      `, [name, list, total, retries, callLimit])
      if (!created.rows[0]) return send(res, 409, { error: 'A draft already exists for this name and list.' })
      return send(res, 201, created.rows[0])
    }

    if (req.method === 'PATCH' && /^\/api\/students\/[^/]+$/.test(path)) {
      const id = path.split('/').pop()
      const body = req.body ?? {}
      await pool.query(`
        UPDATE students SET interest = COALESCE($2, interest), strength = COALESCE($3, strength),
          follow_up_status = COALESCE($4, follow_up_status), updated_at = now()
        WHERE id = $1::uuid
      `, [id, body.interest ?? null, body.strength ?? null, body.followUpStatus ?? null])
      return send(res, 200, { ok: true })
    }

    return send(res, 404, { error: `API route not found: ${path}` })
  } catch (error) {
    console.error(error)
    return send(res, 500, { error: error instanceof Error ? error.message : 'Neon API request failed.' })
  }
}
