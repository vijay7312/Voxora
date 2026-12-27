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

function normalizePhone(value) {
  const digits = String(value ?? '').replace(/\D/g, '').slice(-10)
  return /^[6-9]\d{9}$/.test(digits) ? digits : ''
}

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST')
    return send(res, 405, { error: 'Method not allowed.' })
  }
  const authorization = req.headers.authorization
  if (!authorization?.startsWith('Bearer ')) return send(res, 401, { error: 'Authentication required.' })
  if (!process.env.CLERK_SECRET_KEY) return send(res, 503, { error: 'CLERK_SECRET_KEY is not configured.' })
  try {
    await verifyToken(authorization.slice(7), { secretKey: process.env.CLERK_SECRET_KEY })
  } catch {
    return send(res, 401, { error: 'Invalid or expired Clerk session.' })
  }

  const triggerUrl = process.env.DOGRAH_CAMPAIGN_TRIGGER_URL || process.env.DOGRAH_TRIGGER_URL
  const apiKey = process.env.DOGRAH_API_KEY
  if (!triggerUrl || !apiKey) return send(res, 503, { error: 'Dograh campaign configuration is missing. Set DOGRAH_CAMPAIGN_TRIGGER_URL or DOGRAH_TRIGGER_URL.' })

  const campaignId = req.query.id
  const campaign = await pool.query(
    'SELECT id::text AS id, list_name AS list, call_limit AS "callLimit" FROM campaigns WHERE id = $1::uuid',
    [campaignId],
  )
  if (!campaign.rows[0]) return send(res, 404, { error: 'Campaign not found.' })

  const students = await pool.query(
    `SELECT id::text AS id, name, phone, class_name AS "className"
     FROM students
     WHERE source_list = $1 AND opted_out = false
     ORDER BY created_at
     LIMIT $2`,
    [campaign.rows[0].list, campaign.rows[0].callLimit],
  )

  const initiated = []
  const failed = []
  for (const student of students.rows) {
    const phone = normalizePhone(student.phone)
    if (!phone) {
      failed.push({ studentId: student.id, error: 'Invalid phone number.' })
      continue
    }
    try {
      const response = await fetch(triggerUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-API-Key': apiKey },
        body: JSON.stringify({
          phone_number: `+91${phone}`,
          initial_context: {
            student_id: student.id,
            student_name: student.name,
            class_name: student.className ?? '',
            campaign_id: campaign.rows[0].id,
          },
        }),
      })
      const body = await response.text()
      if (!response.ok) {
        failed.push({ studentId: student.id, error: `Dograh returned ${response.status}.`, upstream: body.slice(0, 500) })
        continue
      }
      let parsed = null
      try { parsed = JSON.parse(body) } catch {}
      initiated.push({ studentId: student.id, response: parsed ?? body })
    } catch (error) {
      failed.push({ studentId: student.id, error: error instanceof Error ? error.message : 'Dograh request failed.' })
    }
  }

  return send(res, 200, { campaignId: campaign.rows[0].id, initiated, failed })
}
