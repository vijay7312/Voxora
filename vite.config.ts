import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '')
  return {
    envPrefix: ['VITE_', 'NEXT_PUBLIC_'],
    plugins: [
      react(),
      {
        name: 'dograh-local-call-test',
        configureServer(server) {
          server.middlewares.use('/__dograh-test/call', (req, res, next) => {
            const host = String(req.headers.host ?? '')
            if (!host.startsWith('127.0.0.1') && !host.startsWith('localhost')) {
              res.statusCode = 403
              res.end('This local telephony test is only available on localhost.')
              return
            }
            if (req.method !== 'POST') {
              res.statusCode = 405
              res.setHeader('Allow', 'POST')
              res.end('Method Not Allowed')
              return
            }

            let body = ''
            req.on('data', (chunk) => { body += chunk })
            req.on('end', async () => {
              try {
                const request = JSON.parse(body) as { phone?: string; name?: string; className?: string }
                const phone = String(request.phone ?? '').replace(/\D/g, '').slice(-10)
                if (!/^[6-9]\d{9}$/.test(phone)) {
                  res.statusCode = 400
                  res.setHeader('Content-Type', 'application/json')
                  res.end(JSON.stringify({ error: 'A valid 10-digit Indian mobile number is required.' }))
                  return
                }
                const triggerUrl = env.DOGRAH_TRIGGER_URL
                const apiKey = env.DOGRAH_API_KEY
                if (!triggerUrl || !apiKey) {
                  res.statusCode = 503
                  res.setHeader('Content-Type', 'application/json')
                  res.end(JSON.stringify({ error: 'Dograh local test configuration is missing.' }))
                  return
                }
                const upstream = await fetch(triggerUrl, {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json', 'X-API-Key': apiKey },
                  body: JSON.stringify({
                    phone_number: `+91${phone}`,
                    initial_context: {
                      student_id: `local-test-${phone}`,
                      student_name: request.name ?? 'Local telephony test',
                      class_name: request.className ?? '',
                    },
                  }),
                })
                const responseBody = await upstream.text()
                res.statusCode = upstream.status
                res.setHeader('Content-Type', upstream.headers.get('content-type') ?? 'application/json')
                res.end(responseBody)
              } catch (error) {
                res.statusCode = 502
                res.setHeader('Content-Type', 'application/json')
                res.end(JSON.stringify({ error: error instanceof Error ? error.message : 'Dograh request failed.' }))
              }
            })
          })
        },
      },
    ],
  }
})
