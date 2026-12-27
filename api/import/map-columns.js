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
  const normalized = headers.map((header) => [header, String(header).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()])
  const find = (terms, exactTerms = []) => {
    for (const term of exactTerms) {
      const exact = normalized.find(([, value]) => value === term)
      if (exact) return exact[0]
    }
    for (const term of terms) {
      const match = normalized.find(([, value]) => value !== 'school name' && value.includes(term))
      if (match) return match[0]
    }
    return ''
  }
  return res.status(200).json({
    name: find(['student name', 'name'], ['name', 'student name']),
    phone: find(['mobile no', 'mobile', 'phone', 'contact'], ['mobile no', 'mobile', 'phone']),
    className: find(['class name', 'class', 'course', 'grade'], ['class', 'class name']),
    parent: find(['parent name', 'parent', 'guardian', 'father', 'mother'], ['parent name', 'guardian']),
  })
}
