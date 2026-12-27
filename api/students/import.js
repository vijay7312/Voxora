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
  if (!authorization?.startsWith('Bearer ')) return send(res, 401, { error: 'Authentication required.' })
  if (!process.env.CLERK_SECRET_KEY) return send(res, 503, { error: 'CLERK_SECRET_KEY is not configured.' })
  try {
    await verifyToken(authorization.slice(7), { secretKey: process.env.CLERK_SECRET_KEY })
    return true
  } catch {
    send(res, 401, { error: 'Invalid or expired Clerk session.' })
    return false
  }
}

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST')
    return send(res, 405, { error: 'Method not allowed.' })
  }
  if (!await authenticate(req, res)) return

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
      lastCall: row.lastCall ? new Date(row.lastCall).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' }) : '—',
      attempts: row.attempts, summary: row.summary ?? '', questions: row.questions ?? [],
      concerns: row.concerns ?? [], callback: row.callback ?? undefined,
      followUpReason: row.followUpReason ?? undefined, followUpStatus: row.followUpStatus, calls: [],
    }))
    return send(res, 201, {
      students,
      upload: { file: fileName, date: new Date().toLocaleDateString('en-IN'), count: imported, status: imported ? 'Imported' : 'No new records' },
      imported,
      skipped: rows.length - imported,
    })
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {})
    return send(res, 500, { error: error instanceof Error ? error.message : 'Student import failed.' })
  } finally {
    client.release()
  }
}
