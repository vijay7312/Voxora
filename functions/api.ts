import { createClerkClient, verifyToken } from '@clerk/backend'
import { attachDatabasePool } from '@neon/functions'
import { GetObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3'
import { getSignedUrl } from '@aws-sdk/s3-request-presigner'
import { Hono } from 'hono'
import { cors } from 'hono/cors'
import { randomUUID } from 'node:crypto'
import { Pool } from 'pg'
import type { Context } from 'hono'
import type { Campaign, CallRecord, Student } from '../src/data'

type Principal = { userId: string; role: string }
type ApiEnv = { Variables: { principal: Principal } }
type DbCall = {
  id: string
  date: string
  durationSeconds: number | null
  outcome: CallRecord['outcome']
  summary: string
  transcript: string | null
}
type DbStudent = Omit<Student, 'calls' | 'lastCall' | 'callback' | 'followUpReason'> & {
  lastCall: Date | null
  callback: string | null
  followUpReason: string | null
  calls: DbCall[] | null
}
type DbCampaign = Campaign
type DbUpload = { file: string; date: Date; count: number; status: string }

const databaseUrl = process.env.DATABASE_URL
const clerkSecretKey = process.env.CLERK_SECRET_KEY
const dograhApiKey = process.env.DOGRAH_API_KEY
const dograhTriggerUrl = process.env.DOGRAH_TRIGGER_URL
const r2AccessKeyId = process.env.R2_ACCESS_KEY_ID
const r2SecretAccessKey = process.env.R2_SECRET_ACCESS_KEY
const r2BucketName = process.env.R2_BUCKET_NAME
const r2Endpoint = process.env.R2_ENDPOINT
const dograhWebhookSecret = process.env.DOGRAH_WEBHOOK_SECRET

if (!databaseUrl) throw new Error('Neon did not provide DATABASE_URL to the API function.')
if (!clerkSecretKey) throw new Error('CLERK_SECRET_KEY is required by the API function.')
if (!dograhApiKey) throw new Error('DOGRAH_API_KEY is required by the API function.')
if (!dograhTriggerUrl) throw new Error('DOGRAH_TRIGGER_URL is required by the API function.')
if (!r2AccessKeyId || !r2SecretAccessKey || !r2BucketName || !r2Endpoint) {
  throw new Error('R2 configuration is required by the API function.')
}

function readAllowedOrigins(value: string | undefined): string[] {
  if (!value) return ['http://localhost:5173', 'http://127.0.0.1:5173']
  return value.split(',').map((entry) => {
    const origin = entry.trim()
    const parsed = new URL(origin)
    if (parsed.origin !== origin || !['http:', 'https:'].includes(parsed.protocol)) {
      throw new Error('APP_ORIGIN must contain comma-separated HTTP or HTTPS origins without paths.')
    }
    return origin
  })
}

const allowedOrigins = readAllowedOrigins(process.env.APP_ORIGIN)
const clerk = createClerkClient({ secretKey: clerkSecretKey })
const pool = new Pool({ connectionString: databaseUrl, max: 5 })
attachDatabasePool(pool)
const r2 = new S3Client({
  region: 'auto',
  endpoint: r2Endpoint,
  forcePathStyle: true,
  credentials: { accessKeyId: r2AccessKeyId, secretAccessKey: r2SecretAccessKey },
})

const app = new Hono<ApiEnv>()
app.use('/api/*', cors({
  origin: allowedOrigins,
  allowHeaders: ['Authorization', 'Content-Type'],
  allowMethods: ['GET', 'POST', 'PATCH', 'OPTIONS'],
  maxAge: 600,
}))

app.get('/health', (c) => c.json({ ok: true, service: 'matrix-admissions-api' }))

app.post('/api/dograh/webhook', async (c) => {
  if (dograhWebhookSecret) {
    const bearer = c.req.header('authorization')?.replace(/^Bearer\s+/i, '')
    const headerSecret = c.req.header('x-dograh-webhook-secret')
    if (bearer !== dograhWebhookSecret && headerSecret !== dograhWebhookSecret) {
      return c.json({ error: 'Invalid webhook secret.' }, 401)
    }
  }

  const payload = await readJson(c)
  if (!isRecord(payload)) return c.json({ error: 'Webhook payload is required.' }, 400)

  const initialContext = isRecord(payload.initial_context)
    ? payload.initial_context
    : isRecord(payload.initialContext)
      ? payload.initialContext
      : {}
  const studentId = typeof initialContext.student_id === 'string'
    ? initialContext.student_id
    : typeof payload.student_id === 'string'
      ? payload.student_id
      : null
  if (!studentId) return c.json({ error: 'student_id is missing from initial_context.' }, 400)

  const student = await pool.query<{ id: string }>('SELECT id::text AS id FROM students WHERE id = $1::uuid', [studentId])
  if (!student.rows[0]) return c.json({ error: 'Student not found.' }, 404)

  const transcriptValue = findPayloadValue(payload, ['transcript', 'transcript_text', 'conversation'])
  let transcript = typeof transcriptValue === 'string'
    ? transcriptValue
    : transcriptValue && typeof transcriptValue !== 'number'
      ? JSON.stringify(transcriptValue)
      : null
  const transcriptUrl = findPayloadValue(payload, ['transcript_url', 'transcript_download_url'])
  if (!transcript && typeof transcriptUrl === 'string') {
    const transcriptResponse = await fetch(transcriptUrl)
    if (transcriptResponse.ok) transcript = await transcriptResponse.text()
  }

  const recordingUrl = findPayloadValue(payload, ['recording_url', 'recordingUrl', 'audio_url'])
  let recordingKey: string | null = null
  if (typeof recordingUrl === 'string') {
    const recordingResponse = await fetch(recordingUrl)
    if (!recordingResponse.ok) return c.json({ error: 'Dograh recording could not be downloaded.' }, 502)
    const runId = findPayloadValue(payload, ['workflow_run_id', 'workflowRunId', 'run_id'])
    const safeRunId = typeof runId === 'string' || typeof runId === 'number'
      ? String(runId).replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, 80)
      : randomUUID()
    const contentType = recordingResponse.headers.get('content-type') ?? 'audio/mpeg'
    const extension = contentType.includes('wav') ? 'wav' : contentType.includes('ogg') ? 'ogg' : 'mp3'
    recordingKey = `recordings/${studentId}/${safeRunId}.${extension}`
    await r2.send(new PutObjectCommand({
      Bucket: r2BucketName,
      Key: recordingKey,
      Body: new Uint8Array(await recordingResponse.arrayBuffer()),
      ContentType: contentType,
    }))
  }

  const gathered = isRecord(payload.gathered_context)
    ? payload.gathered_context
    : isRecord(payload.gatheredContext)
      ? payload.gatheredContext
      : {}
  const disposition = typeof gathered.call_disposition === 'string'
    ? gathered.call_disposition
    : typeof payload.call_disposition === 'string'
      ? payload.call_disposition
      : ''
  const sentiment = typeof gathered.sentiment === 'string' ? gathered.sentiment : ''
  const rawOutcome = findPayloadValue(payload, ['outcome', 'call_status', 'status'])
  const outcome = normalizeDograhOutcome(rawOutcome)
  const duration = normalizeDuration(findPayloadValue(payload, ['duration_seconds', 'durationSeconds', 'duration']))
  const summary = [disposition, sentiment].filter(Boolean).join(' · ') || 'Dograh call completed.'

  const attempt = await pool.query<{ attempt: number }>(
    'SELECT COALESCE(max(attempt_number), 0) + 1 AS attempt FROM call_records WHERE student_id = $1::uuid',
    [studentId],
  )
  await pool.query(`
    INSERT INTO call_records (
      id, student_id, campaign_id, attempt_number, called_at, duration_seconds,
      outcome, summary, transcript, recording_key
    )
    VALUES ($1, $2, NULL, $3, now(), $4, $5, $6, $7, $8)
  `, [randomUUID(), studentId, attempt.rows[0]?.attempt ?? 1, duration, outcome, summary, transcript, recordingKey])

  await pool.query(`
    UPDATE students
    SET call_status = $2,
        attempts = attempts + 1,
        last_call_at = now(),
        summary = CASE WHEN $3 <> '' THEN $3 ELSE summary END,
        updated_at = now()
    WHERE id = $1::uuid
  `, [studentId, outcome === 'Completed' ? 'Completed' : outcome, summary])

  return c.json({ ok: true, studentId, recordingKey })
})

app.use('/api/*', async (c, next) => {
  const authorization = c.req.header('authorization')
  if (!authorization?.startsWith('Bearer ')) {
    return c.json({ error: 'Authentication required.' }, 401)
  }

  let userId: string
  try {
    const claims = await verifyToken(authorization.slice(7), {
      secretKey: clerkSecretKey,
      authorizedParties: allowedOrigins,
    })
    if (typeof claims.sub !== 'string' || !claims.sub) {
      return c.json({ error: 'Invalid Clerk session.' }, 401)
    }
    userId = claims.sub
  } catch {
    return c.json({ error: 'Invalid or expired Clerk session.' }, 401)
  }

  let role: string
  try {
    const user = await clerk.users.getUser(userId)
    const metadataRole = user.publicMetadata.role
    role = typeof metadataRole === 'string' ? metadataRole : 'staff'
  } catch (error) {
    console.error('Clerk user lookup failed.', error)
    return c.json({ error: 'Unable to verify your account role right now.' }, 503)
  }

  if (!['staff', 'owner', 'admin'].includes(role)) {
    return c.json({ error: 'Your account is not permitted to access this workspace.' }, 403)
  }

  c.set('principal', { userId, role })
  await next()
})

app.post('/api/import/map-columns', async (c) => {
  const body = await readJson(c)
  if (!isRecord(body) || !Array.isArray(body.headers)) {
    return c.json({ error: 'Spreadsheet headers are required.' }, 400)
  }
  const headers = body.headers.filter((header): header is string => typeof header === 'string')
  const samples = isRecord(body.samples) ? body.samples : {}
  const heuristic = mapHeadersHeuristically(headers)

  const geminiKey = process.env.GEMINI_API_KEY
  if (geminiKey) {
    try {
      const prompt = `Map spreadsheet headers to exactly these fields: name, phone, className, parent. Return only a JSON object. Each value must be a header from this list or empty string. Headers: ${JSON.stringify(headers)}. Sample values: ${JSON.stringify(samples)}. Header aliases include Mobile, Mobile No, Contact, Phone; Student Name/Name; Parent/Father/Mother/Guardian; Class/Course/Grade. Never invent headers.`
      const response = await fetch(
        'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent',
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-goog-api-key': geminiKey,
          },
          body: JSON.stringify({
            contents: [{ role: 'user', parts: [{ text: prompt }] }],
            generationConfig: { temperature: 0, responseMimeType: 'application/json' },
          }),
        },
      )
      if (response.ok) {
        const result = await response.json() as {
          candidates?: { content?: { parts?: { text?: string }[] } }[]
        }
        const content = result.candidates?.[0]?.content?.parts?.map((part) => part.text ?? '').join('')
        if (content) {
          const parsed = JSON.parse(content.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '')) as Record<string, unknown>
          const aiMap = {
            name: validMappedHeader(parsed.name, headers),
            phone: validMappedHeader(parsed.phone, headers),
            className: validMappedHeader(parsed.className, headers),
            parent: validMappedHeader(parsed.parent, headers),
          }
          if (aiMap.name || aiMap.phone) return c.json(aiMap)
        }
      }
    } catch (error) {
      console.warn('Direct Gemini column mapping unavailable; trying Neon fallback.', error)
    }
  }

  const gatewayUrl = process.env.NEON_AI_GATEWAY_BASE_URL
  const gatewayToken = process.env.NEON_AI_GATEWAY_TOKEN
  if (gatewayUrl && gatewayToken) {
    try {
      const response = await fetch(`${gatewayUrl.replace(/\/+$/, '')}/v1/chat/completions`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${gatewayToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model: 'gpt-5-mini',
          temperature: 0,
          response_format: { type: 'json_object' },
          messages: [
            {
              role: 'system',
              content: 'Map spreadsheet headers to exactly these fields: name, phone, className, parent. Return JSON object with each field mapped to a header from the provided headers or empty string. Header aliases include Mobile, Mobile No, Contact, Phone; Student Name/Name; Parent/Father/Mother/Guardian; Class/Course/Grade. Never invent headers.',
            },
            {
              role: 'user',
              content: JSON.stringify({ headers, samples }),
            },
          ],
        }),
      })
      if (response.ok) {
        const result = await response.json() as { choices?: { message?: { content?: string } }[] }
        const content = result.choices?.[0]?.message?.content
        if (content) {
          const parsed = JSON.parse(content) as Record<string, unknown>
          const aiMap = {
            name: validMappedHeader(parsed.name, headers),
            phone: validMappedHeader(parsed.phone, headers),
            className: validMappedHeader(parsed.className, headers),
            parent: validMappedHeader(parsed.parent, headers),
          }
          if (aiMap.name || aiMap.phone) return c.json(aiMap)
        }
      }
    } catch (error) {
      console.warn('AI column mapping unavailable; using heuristic mapping.', error)
    }
  }

  return c.json(heuristic)
})

app.get('/api/recordings/*', async (c) => {
  const key = c.req.param('*')
  if (!key) return c.json({ error: 'Recording key is required.' }, 400)
  const url = await getSignedUrl(r2, new GetObjectCommand({
    Bucket: r2BucketName,
    Key: key,
  }), { expiresIn: 900 })
  return c.json({ url })
})

app.get('/api/dashboard', async (c) => {
  const [studentResult, campaignResult, uploadResult] = await Promise.all([
    pool.query<DbStudent>(`
      SELECT
        s.id::text AS id,
        s.name,
        s.phone,
        s.class_name AS "className",
        s.parent_name AS parent,
        s.source_list AS "sourceList",
        s.call_status AS "callStatus",
        s.interest,
        s.strength,
        s.last_call_at AS "lastCall",
        s.attempts,
        s.summary,
        s.questions,
        s.concerns,
        s.callback,
        s.follow_up_reason AS "followUpReason",
        s.follow_up_status AS "followUpStatus",
        COALESCE(
          json_agg(json_build_object(
            'id', calls.id::text,
            'date', calls.called_at,
            'durationSeconds', calls.duration_seconds,
            'outcome', calls.outcome,
            'summary', calls.summary,
            'transcript', calls.transcript
          ) ORDER BY calls.called_at DESC) FILTER (WHERE calls.id IS NOT NULL),
          '[]'::json
        ) AS calls
      FROM students s
      LEFT JOIN call_records calls ON calls.student_id = s.id
      GROUP BY s.id
      ORDER BY s.created_at DESC
    `),
    pool.query<DbCampaign>(`
      SELECT id::text AS id, name, list_name AS list, status, total, retries, call_limit AS "callLimit"
      FROM campaigns
      ORDER BY created_at DESC
    `),
    pool.query<{ file: string; date: Date; count: number }>(`
      SELECT file_name AS file, created_at AS date, imported_count AS count
      FROM student_uploads
      ORDER BY created_at DESC
      LIMIT 20
    `),
  ])

  const students = studentResult.rows.map(toStudent)
  const campaigns = campaignResult.rows
  const uploads: DbUpload[] = uploadResult.rows.map((upload) => ({
    ...upload,
    status: upload.count > 0 ? 'Imported' : 'No new records',
  }))

  return c.json({ students, campaigns, uploads })
})

app.post('/api/students/import', async (c) => {
  const contentLength = Number(c.req.header('content-length') ?? 0)
  if (contentLength > 10_000_000) return c.json({ error: 'Import payload is too large.' }, 413)

  const body = await readJson(c)
  if (!isRecord(body) || typeof body.fileName !== 'string' || !Array.isArray(body.rows)) {
    return c.json({ error: 'A file name and student rows are required.' }, 400)
  }

  const fileName = body.fileName.trim()
  if (!fileName || fileName.length > 255) {
    return c.json({ error: 'The file name must be between 1 and 255 characters.' }, 400)
  }
  if (body.rows.length === 0 || body.rows.length > 5000) {
    return c.json({ error: 'Imports must contain between 1 and 5,000 rows.' }, 400)
  }

  const seenPhones = new Set<string>()
  const preparedRows: {
    id: string
    name: string
    phone: string
    phone_normalized: string
    class_name: string
    parent_name: string
    source_list: string
  }[] = []

  for (const rawRow of body.rows) {
    if (!isRecord(rawRow)) continue
    const name = typeof rawRow.name === 'string' ? rawRow.name.trim() : ''
    const phoneInput = typeof rawRow.phone === 'string' ? rawRow.phone.trim() : ''
    const normalizedPhone = normalizePhone(phoneInput)
    const className = typeof rawRow.className === 'string' ? rawRow.className.trim() : ''
    const parentName = typeof rawRow.parentName === 'string' ? rawRow.parentName.trim() : ''

    if (
      !name || name.length > 160 || !normalizedPhone ||
      className.length > 160 || parentName.length > 160 ||
      seenPhones.has(normalizedPhone)
    ) {
      continue
    }

    seenPhones.add(normalizedPhone)
    preparedRows.push({
      id: randomUUID(),
      name,
      phone: `+91 ${normalizedPhone.slice(0, 5)} ${normalizedPhone.slice(5)}`,
      phone_normalized: normalizedPhone,
      class_name: className,
      parent_name: parentName,
      source_list: fileName,
    })
  }

  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    const inserted = await client.query<DbStudent>(`
      INSERT INTO students (id, name, phone, phone_normalized, class_name, parent_name, source_list)
      SELECT id, name, phone, phone_normalized, class_name, parent_name, source_list
      FROM jsonb_to_recordset($1::jsonb) AS input_row(
        id uuid,
        name text,
        phone text,
        phone_normalized char(10),
        class_name text,
        parent_name text,
        source_list text
      )
      ON CONFLICT (phone_normalized) DO NOTHING
      RETURNING
        id::text AS id,
        name,
        phone,
        class_name AS "className",
        parent_name AS parent,
        source_list AS "sourceList",
        call_status AS "callStatus",
        interest,
        strength,
        last_call_at AS "lastCall",
        attempts,
        summary,
        questions,
        concerns,
        callback,
        follow_up_reason AS "followUpReason",
        follow_up_status AS "followUpStatus"
    `, [JSON.stringify(preparedRows)])

    const importedCount = inserted.rowCount ?? inserted.rows.length
    const skippedCount = body.rows.length - importedCount
    await client.query(`
      INSERT INTO student_uploads (id, file_name, total_count, imported_count, skipped_count, created_by)
      VALUES ($1, $2, $3, $4, $5, $6)
    `, [randomUUID(), fileName, body.rows.length, importedCount, skippedCount, c.get('principal').userId])
    await client.query('COMMIT')

    const upload = {
      file: fileName,
      date: new Date().toLocaleDateString('en-IN'),
      count: importedCount,
      status: importedCount > 0 ? 'Imported' : 'No new records',
    }
    return c.json({
      students: inserted.rows.map((row) => toStudent({ ...row, calls: [] })),
      upload,
      imported: importedCount,
      skipped: skippedCount,
    }, 201)
  } catch (error) {
    await client.query('ROLLBACK')
    throw error
  } finally {
    client.release()
  }
})

app.patch('/api/students/:id', async (c) => {
  const id = c.req.param('id')
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id)) {
    return c.json({ error: 'Invalid student ID.' }, 400)
  }

  const body = await readJson(c)
  if (!isRecord(body)) return c.json({ error: 'A classification update is required.' }, 400)

  const interests = ['Willing', 'Not willing', 'Follow-up', 'Undetermined']
  const strengths = ['Strong', 'Medium', 'Weak', '—']
  const followUpStatuses = ['Open', 'Scheduled', 'Completed']
  const interest = body.interest === undefined ? null : body.interest
  const strength = body.strength === undefined ? null : body.strength
  const followUpStatus = body.followUpStatus === undefined ? null : body.followUpStatus
  if (
    (interest !== null && (typeof interest !== 'string' || !interests.includes(interest))) ||
    (strength !== null && (typeof strength !== 'string' || !strengths.includes(strength))) ||
    (followUpStatus !== null && (typeof followUpStatus !== 'string' || !followUpStatuses.includes(followUpStatus))) ||
    (interest === null && strength === null && followUpStatus === null)
  ) {
    return c.json({ error: 'Choose a valid interest status, strength, or follow-up status.' }, 400)
  }

  const result = await pool.query<{ id: string; interest: Student['interest']; strength: Student['strength']; followUpStatus: Student['followUpStatus'] }>(`
    UPDATE students
    SET interest = COALESCE($2, interest),
        strength = COALESCE($3, strength),
        follow_up_status = COALESCE($4, follow_up_status),
        updated_at = now()
    WHERE id = $1::uuid
    RETURNING id::text AS id, interest, strength, follow_up_status AS "followUpStatus"
  `, [id, interest, strength, followUpStatus])

  if (!result.rows[0]) return c.json({ error: 'Student not found.' }, 404)
  return c.json(result.rows[0])
})

app.post('/api/students/:id/call', async (c) => {
  const id = c.req.param('id')
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id)) {
    return c.json({ error: 'Invalid student ID.' }, 400)
  }
  const result = await pool.query<{ id: string; name: string; phone: string; className: string }>(`
    SELECT id::text AS id, name, phone, class_name AS "className"
    FROM students
    WHERE id = $1::uuid AND opted_out = false
  `, [id])
  const student = result.rows[0]
  if (!student) return c.json({ error: 'Student not found or opted out.' }, 404)
  const phone = normalizePhone(student.phone)
  if (!phone) return c.json({ error: 'Student has no valid Indian mobile number.' }, 400)

  try {
    const response = await fetch(dograhTriggerUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-API-Key': dograhApiKey },
      body: JSON.stringify({
        phone_number: `+91${phone}`,
        initial_context: { student_id: student.id, student_name: student.name, class_name: student.className },
      }),
    })
    const body = await response.text()
    if (!response.ok) return c.json({ error: `Dograh returned ${response.status}.`, upstream: body.slice(0, 500) }, 502)
    return c.json({ initiated: body ? JSON.parse(body) : { ok: true } })
  } catch (error) {
    return c.json({ error: error instanceof Error ? error.message : 'Dograh request failed.' }, 502)
  }
})

app.post('/api/campaigns', async (c) => {
  const body = await readJson(c)
  if (!isRecord(body)) return c.json({ error: 'Campaign details are required.' }, 400)

  const name = typeof body.name === 'string' ? body.name.trim() : ''
  const list = typeof body.list === 'string' ? body.list.trim() : ''
  const retries = body.retries
  const callLimit = body.callLimit
  if (
    !name || name.length > 120 || !list ||
    typeof retries !== 'number' || !Number.isInteger(retries) || retries < 0 || retries > 3 ||
    typeof callLimit !== 'number' || !Number.isInteger(callLimit) || callLimit < 1
  ) {
    return c.json({ error: 'Provide a campaign name, imported list, retry limit from 0 to 3, and call limit.' }, 400)
  }
  if (callLimit > total) return c.json({ error: 'Call limit cannot exceed the number of students in the list.' }, 400)

  const eligible = await pool.query<{ total: number }>(
    'SELECT count(*)::int AS total FROM students WHERE source_list = $1 AND opted_out = false',
    [list],
  )
  const total = eligible.rows[0]?.total ?? 0
  if (total === 0) return c.json({ error: 'That list has no eligible students.' }, 400)

  const campaign = await pool.query<Campaign>(`
    INSERT INTO campaigns (id, name, list_name, status, total, retries, call_limit, created_by)
    VALUES ($1, $2, $3, 'Draft', $4, $5, $6, $7)
    ON CONFLICT (name, list_name) DO NOTHING
    RETURNING id::text AS id, name, list_name AS list, status, total, retries, call_limit AS "callLimit"
  `, [randomUUID(), name, list, total, retries, callLimit, c.get('principal').userId])

  if (!campaign.rows[0]) {
    return c.json({ error: 'A draft with this name already exists for that student list.' }, 409)
  }
  return c.json(campaign.rows[0], 201)
})

app.post('/api/campaigns/:id/start', async (c) => {
  const campaignId = c.req.param('id')
  const campaign = await pool.query<{ id: string; list: string; callLimit: number }>(`
    SELECT id::text AS id, list_name AS list, call_limit AS "callLimit"
    FROM campaigns
    WHERE id = $1::uuid
  `, [campaignId])

  if (!campaign.rows[0]) return c.json({ error: 'Campaign not found.' }, 404)

  const students = await pool.query<{ id: string; name: string; phone: string; className: string }>(`
    SELECT id::text AS id, name, phone, class_name AS "className"
    FROM students
    WHERE source_list = $1 AND opted_out = false
    ORDER BY created_at
    LIMIT $2
  `, [campaign.rows[0].list, campaign.rows[0].callLimit])

  const initiated: { studentId: string; workflowRunId?: unknown; workflowRunName?: unknown }[] = []
  const failed: { studentId: string; error: string }[] = []

  for (const student of students.rows) {
    const normalized = normalizePhone(student.phone)
    if (!normalized) {
      failed.push({ studentId: student.id, error: 'Invalid phone number.' })
      continue
    }

    try {
      const response = await fetch(dograhTriggerUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-API-Key': dograhApiKey,
        },
        body: JSON.stringify({
          phone_number: `+91${normalized}`,
          initial_context: {
            student_id: student.id,
            student_name: student.name,
            class_name: student.className,
          },
        }),
      })
      const body: unknown = await response.json().catch(() => null)
      if (!response.ok) {
        failed.push({ studentId: student.id, error: `Dograh returned ${response.status}.` })
        continue
      }
      const record = isRecord(body) ? body : {}
      initiated.push({
        studentId: student.id,
        workflowRunId: record.workflow_run_id,
        workflowRunName: record.workflow_run_name,
      })
    } catch (error) {
      failed.push({
        studentId: student.id,
        error: error instanceof Error ? error.message : 'Dograh request failed.',
      })
    }
  }

  return c.json({ campaignId, initiated, failed })
})

app.get('/api/admin/summary', async (c) => {
  if (!['owner', 'admin'].includes(c.get('principal').role)) {
    return c.json({ error: 'Owner access is required.' }, 403)
  }

  const result = await pool.query<{
    students: number
    campaigns: number
    calls: number
    recordings: number
  }>(`
    SELECT
      (SELECT count(*)::int FROM students) AS students,
      (SELECT count(*)::int FROM campaigns) AS campaigns,
      (SELECT count(*)::int FROM call_records) AS calls,
      (SELECT count(*)::int FROM call_records WHERE recording_key IS NOT NULL) AS recordings
  `)

  return c.json(result.rows[0])
})

function toStudent(row: DbStudent): Student {
  return {
    id: row.id,
    name: row.name,
    phone: row.phone,
    className: row.className,
    parent: row.parent,
    sourceList: row.sourceList,
    callStatus: row.callStatus,
    interest: row.interest,
    strength: row.strength,
    lastCall: row.lastCall ? new Date(row.lastCall).toISOString() : '—',
    attempts: row.attempts,
    summary: row.summary,
    questions: row.questions ?? [],
    concerns: row.concerns ?? [],
    callback: row.callback ?? undefined,
    followUpReason: row.followUpReason ?? undefined,
    followUpStatus: row.followUpStatus,
    calls: (row.calls ?? []).map((call) => ({
      id: call.id,
      date: new Date(call.date).toISOString(),
      duration: formatDuration(call.durationSeconds),
      outcome: call.outcome,
      summary: call.summary,
      ...(call.transcript ? { transcript: call.transcript } : {}),
    })),
  }
}

function formatDuration(seconds: number | null): string {
  if (seconds === null) return '—'
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`
}

function normalizePhone(phone: string): string | null {
  const digits = phone.replace(/\D/g, '')
  const normalized = digits.length === 12 && digits.startsWith('91') ? digits.slice(2) : digits
  return /^[6-9]\d{9}$/.test(normalized) ? normalized : null
}

function findPayloadValue(payload: unknown, keys: string[]): unknown {
  if (!payload || typeof payload !== 'object') return undefined
  const queue: unknown[] = [payload]
  const seen = new Set<object>()
  while (queue.length) {
    const value = queue.shift()
    if (!value || typeof value !== 'object' || seen.has(value)) continue
    seen.add(value)
    if (Array.isArray(value)) {
      queue.push(...value)
      continue
    }
    const record = value as Record<string, unknown>
    for (const key of keys) {
      if (record[key] !== undefined) return record[key]
    }
    queue.push(...Object.values(record))
  }
  return undefined
}

function normalizeDograhOutcome(value: unknown): 'Completed' | 'Unanswered' | 'Failed' | 'Busy' {
  const text = typeof value === 'string' ? value.toLowerCase() : ''
  if (text.includes('busy')) return 'Busy'
  if (text.includes('unanswered') || text.includes('no answer') || text.includes('unavailable')) return 'Unanswered'
  if (text.includes('fail') || text.includes('error')) return 'Failed'
  return 'Completed'
}

function normalizeDuration(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value) && value >= 0) return Math.floor(value)
  if (typeof value === 'string' && /^\d+$/.test(value)) return Number(value)
  return null
}

function mapHeadersHeuristically(headers: string[]): { name: string; phone: string; className: string; parent: string } {
  const find = (terms: string[], fallbackTerms: string[] = []) => {
    const normalized = headers.map((header) => header.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim())
    for (const term of [...terms, ...fallbackTerms]) {
      const index = normalized.findIndex((header) => header.includes(term))
      if (index >= 0) return headers[index]
    }
    return ''
  }
  return {
    name: find(['student name', 'student', 'name']),
    phone: find(['mobile number', 'mobile no', 'mobile', 'phone number', 'phone', 'contact number', 'contact']),
    className: find(['class', 'course', 'grade', 'standard']),
    parent: find(['parent name', 'parent', 'guardian', 'father', 'mother']),
  }
}

function validMappedHeader(value: unknown, headers: string[]): string {
  return typeof value === 'string' && headers.includes(value) ? value : ''
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

async function readJson(c: Context<ApiEnv>): Promise<unknown> {
  try {
    return await c.req.json<unknown>()
  } catch {
    return null
  }
}

export default app
