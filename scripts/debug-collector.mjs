// The collector for the on-device event log (src/app/debugLog.ts): a page opened with `?debug` POSTs its lines here in batches, and each
// line is appended to a JSON Lines file, with the session and the time it arrived.
//
//   node scripts/debug-collector.mjs [--host <this computer's LAN or Tailscale address>] [--port 8787] [--out <file>]
//
// Without --host it listens on this computer only (127.0.0.1): give the address the tablet reaches it at.
//
// GET / answers with how many lines have arrived (open it on the tablet to check it can reach the computer). Stop it with Ctrl+C.
import { appendFileSync, mkdirSync } from 'node:fs'
import { createServer } from 'node:http'
import path from 'node:path'

const arg = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`)
  return i > 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback
}
const host = arg('host', '127.0.0.1')
const port = Number(arg('port', '8787'))
const out = path.resolve(arg('out', '.superpowers/sdd/2026-11-26-m3-tablet-first-layout/device-log.jsonl'))
mkdirSync(path.dirname(out), { recursive: true })

let received = 0
const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type' }

const server = createServer((req, res) => {
  if (req.method === 'OPTIONS') return res.writeHead(204, cors).end()
  if (req.method === 'GET') return res.writeHead(200, { ...cors, 'Content-Type': 'text/plain' }).end(`debug collector: ${received} lines received, written to ${out}\n`)
  if (req.method !== 'POST') return res.writeHead(405, cors).end()
  const chunks = []
  req.on('data', (c) => chunks.push(c))
  req.on('end', () => {
    try {
      const { session, batch, lines } = JSON.parse(Buffer.concat(chunks).toString('utf8'))
      const at = new Date().toISOString()
      appendFileSync(out, lines.map((l) => JSON.stringify({ session, batch, at, ...l })).join('\n') + '\n')
      received += lines.length
      const notes = lines.filter((l) => l.kind !== 'event' || !/move|over|out/.test(l.type)).length
      console.log(`${at} session ${session} batch ${batch}: ${lines.length} lines (${notes} other than moves), ${received} in all`)
      res.writeHead(204, cors).end()
    } catch (err) {
      console.error('bad batch:', err.message)
      res.writeHead(400, cors).end()
    }
  })
})
server.listen(port, host, () => console.log(`debug collector on http://${host}:${port}/, appending to ${out}`))
