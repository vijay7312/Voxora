import { verifyToken } from '@clerk/backend'

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed.' })
  const authorization = req.headers.authorization
  if (!authorization?.startsWith('Bearer ')) return res.status(401).json({ error: 'Authentication required.' })
  if (!process.env.CLERK_SECRET_KEY) return res.status(503).json({ error: 'CLERK_SECRET_KEY is not configured.' })
  try {
    await verifyToken(authorization.slice(7), { secretKey: process.env.CLERK_SECRET_KEY })
  } catch {
    return res.status(401).json({ error: 'Invalid or expired Clerk session.' })
  }
  const headers = Array.isArray(req.body?.headers) ? req.body.headers : []
  const lower = headers.map((header) => [header, String(header).toLowerCase()])
  const find = (terms) => lower.find(([, value]) => terms.some((term) => value.includes(term)))?.[0] ?? ''
  return res.status(200).json({
    name: find(['student name', 'name']),
    phone: find(['mobile no', 'mobile', 'phone', 'contact']),
    className: find(['class name', 'class', 'course', 'grade']),
    parent: find(['parent name', 'parent', 'guardian', 'father', 'mother']),
  })
}
