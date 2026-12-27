import { verifyToken } from '@clerk/backend'

function normalizePhone(value) {
  const digits = String(value ?? '').replace(/\D/g, '').slice(-10)
  return /^[6-9]\d{9}$/.test(digits) ? digits : ''
}

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST')
    return res.status(405).json({ error: 'Method not allowed.' })
  }

  const authorization = req.headers.authorization
  if (!authorization?.startsWith('Bearer ')) {
    return res.status(401).json({ error: 'Authentication required.' })
  }

  const secretKey = process.env.CLERK_SECRET_KEY
  if (!secretKey) {
    return res.status(503).json({ error: 'CLERK_SECRET_KEY is not configured.' })
  }

  try {
    await verifyToken(authorization.slice(7), { secretKey })
  } catch {
    return res.status(401).json({ error: 'Invalid or expired Clerk session.' })
  }

  const triggerUrl = process.env.DOGRAH_TRIGGER_URL
  const apiKey = process.env.DOGRAH_API_KEY
  if (!triggerUrl || !apiKey) {
    return res.status(503).json({ error: 'Dograh server configuration is missing.' })
  }

  const phone = normalizePhone(req.body?.phone)
  if (!phone) {
    return res.status(400).json({ error: 'A valid 10-digit Indian mobile number is required.' })
  }

  try {
    const upstream = await fetch(triggerUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-API-Key': apiKey },
      body: JSON.stringify({
        phone_number: `+91${phone}`,
        initial_context: {
          student_id: `vercel-call-${phone}`,
          student_name: typeof req.body.name === 'string' ? req.body.name : 'Voxora call',
          class_name: typeof req.body.className === 'string' ? req.body.className : '',
        },
      }),
    })
    const body = await upstream.text()
    if (!upstream.ok) {
      return res.status(502).json({ error: `Dograh returned ${upstream.status}.`, upstream: body.slice(0, 500) })
    }
    res.setHeader('Content-Type', upstream.headers.get('content-type') ?? 'application/json')
    return res.status(200).send(body)
  } catch (error) {
    return res.status(502).json({ error: error instanceof Error ? error.message : 'Dograh request failed.' })
  }
}
