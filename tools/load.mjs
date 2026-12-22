// Load test against a development instance started with TRUST_PROXY=true (every client gets its own address).
// node tools/load.mjs http://127.0.0.1:5173 [clients] [seconds] [pause in ms, 0 = as fast as possible] [files]
// With `files` the first account gets that many (needs a high RATE_ACCOUNT); its times are listed on their own.
import http from 'node:http'
import { randomUUID, randomBytes } from 'node:crypto'
import { gunzipSync, brotliDecompressSync } from 'node:zlib'
const [target = 'http://127.0.0.1:5173', clients = '200', seconds = '20', pause = '1000', files = '0'] =
  process.argv.slice(2)
const origin = process.env.ORIGIN || target,
  agent = new http.Agent({ keepAlive: true, maxSockets: Infinity })
const times = {},
  errors = {},
  sync = []
let count = 0,
  bytes = 0,
  running = false
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
function call(client, method, path, body, extra = {}, kind = path.split(/[/?]/)[0]) {
  const start = performance.now()
  return new Promise((resolve, reject) => {
    const req = http.request(
      target + (path.startsWith('/') ? path : '/api/v1/' + path),
      {
        method,
        agent,
        headers: {
          cookie: client.cookie || '',
          'x-forwarded-for': client.ip,
          'accept-encoding': 'br, gzip',
          ...(method === 'POST'
            ? {
                origin,
                'x-browseros': '1',
                'content-type': 'application/json',
                'content-length': body.length,
              }
            : {}),
          ...extra,
        },
      },
      (res) => {
        const chunks = []
        res.on('data', (c) => chunks.push(c))
        res.on('error', reject)
        res.on('end', () => {
          let data = Buffer.concat(chunks)
          if (running) {
            count++
            bytes += data.length
            ;(times[(client.large ? 'large ' : '') + kind] ??= []).push(performance.now() - start)
            if (res.statusCode >= 400) {
              const id = kind + ' ' + res.statusCode
              errors[id] = (errors[id] || 0) + 1
            }
          }
          if (res.headers['content-encoding'] === 'br') data = brotliDecompressSync(data)
          if (res.headers['content-encoding'] === 'gzip') data = gunzipSync(data)
          resolve({ status: res.statusCode, headers: res.headers, data })
        })
      },
    )
    req.on('error', (e) => {
      if (running) errors[kind + ' ' + e.code] = (errors[kind + ' ' + e.code] || 0) + 1
      resolve({ status: 0, headers: {}, data: Buffer.alloc(0) })
    })
    req.end(body)
  })
}
const post = (c, path, value, extra) => call(c, 'POST', path, Buffer.from(JSON.stringify(value)), extra)
async function load(c) {
  const r = await call(c, 'GET', 'state' + (c.revision ? '?delta=1&since=' + c.revision : ''))
  if (r.status !== 200) return
  accept(c, JSON.parse(r.data))
}
function accept(c, { changes, ...state }) {
  if (c.state?.rev > state.rev) return
  if (changes?.items) {
    const items = new Map(c.state.items.map((i) => [i.id, i]))
    for (const id of changes.items.drop) items.delete(id)
    for (const i of changes.items.set) items.set(i.id, i)
    state.items = [...items.values()]
  }
  c.revision = state.revision
  Object.assign((c.state ??= {}), state)
  const sent = c.peer?.sent.get(c.state.settings.accent)
  if (sent && running) {
    sync.push(performance.now() - sent)
    c.peer.sent.clear()
  }
}
function listen(c) {
  const req = http.get(
    target + '/api/v1/events',
    { agent: false, headers: { cookie: c.cookie, 'x-forwarded-for': c.ip } },
    (res) =>
      res.on('data', (d) => {
        const revision = /data: (.*)\n/.exec(d)?.[1]
        if (revision && revision !== c.revision) void load(c)
      }),
  )
  req.on('error', () => {})
  c.stream = req
}
async function act(c) {
  const dice = Math.random(),
    file = c.state.items.find((i) => !i.folder && i.name === 'last.txt')
  const since = c.revision ? { 'x-since': c.revision, 'x-delta': '1' } : {}
  const id = { 'x-request-id': randomUUID(), ...since }
  let answer
  if (dice < 0.4) {
    const accent = '#' + randomBytes(3).toString('hex')
    c.sent.set(accent, performance.now())
    answer = await post(c, 'action', { type: 'settings', patch: { accent } }, id)
  } else if (dice < 0.65) {
    const command = file
      ? { type: 'write', id: file.id, rev: file.rev }
      : { type: 'write', name: 'last.txt', parent: 'documents' }
    answer = await call(
      c,
      'POST',
      'action',
      randomBytes(10240),
      {
        ...id,
        'content-type': 'application/octet-stream',
        'x-command': encodeURIComponent(JSON.stringify(command)),
      },
      'write',
    )
  } else if (dice < 0.9 && file) return call(c, 'GET', 'file/' + file.id)
  else return call(c, 'GET', '/', undefined, {}, 'index')
  // Like the desktop: the state comes with the answer, only older versions need a second request.
  if (c.revision && answer.status === 200) accept(c, JSON.parse(answer.data).state)
  else await load(c)
}
const all = []
for (let i = 0; i < Number(clients); i++)
  all.push({ ip: '10.' + (i >> 8) + '.' + (i & 255) + '.7', sent: new Map() })
const password = randomUUID(),
  run = randomUUID().slice(0, 8)
// Two devices per account; the second one measures how fast changes arrive.
for (let i = 0; i < all.length; i += 16)
  await Promise.all(
    all.slice(i, i + 16).map(async (c, j) => {
      const n = i + j
      if (n % 2) return
      for (const [k, type] of ['register', 'login'].entries()) {
        const device = all[n + k]
        if (!device) return
        const r = await post(device, 'session', { type, name: 'load' + run + n, password })
        if (r.status !== 200) throw Error('Anmeldung: ' + r.status + ' ' + r.data)
        device.cookie = String(r.headers['set-cookie']).split(';')[0]
      }
      if (all[n + 1]) all[n + 1].peer = c
    }),
  )
if (Number(files)) {
  const [c, second] = all,
    id = () => ({ 'x-request-id': randomUUID() })
  c.large = second.large = true
  const make = async (command) => {
    const r = await post(c, 'action', command, id())
    if (r.status !== 200) throw Error('Dateien anlegen: ' + r.status + ' ' + r.data)
    return JSON.parse(r.data).id
  }
  const folder = (parent) => make({ type: 'create', name: 'Ordner', parent, folder: true })
  // Copies of copies: a folder of ten files, again and again
  const top = await folder('documents'),
    ten = await folder(top)
  for (let i = 0; i < 9; i++)
    await call(c, 'POST', 'action', randomBytes(100), {
      ...id(),
      'content-type': 'application/octet-stream',
      'x-command': encodeURIComponent(
        JSON.stringify({ type: 'write', name: 'Datei ' + i + '.txt', parent: ten }),
      ),
    })
  for (let count = 20; count + 12 <= Number(files); count += 10)
    await make({ type: 'file', op: 'copy', id: ten, parent: top })
}
await Promise.all(all.map(load))
all.forEach(listen)
await wait(1500)
running = true
const start = performance.now(),
  end = start + Number(seconds) * 1000
await Promise.all(
  all.map(async (c) => {
    await wait(Math.random() * Number(pause))
    while (performance.now() < end) {
      await act(c)
      if (Number(pause)) await wait(Number(pause) * (0.5 + Math.random()))
    }
  }),
)
running = false
const elapsed = (performance.now() - start) / 1000
const at = (list, q) => Math.round(list.sort((a, b) => a - b)[Math.floor(list.length * q)] * 10) / 10
const summary = {
  // The figure to compare: newer versions need fewer requests for the same action.
  actionsPerSecond: Math.round(
    Object.entries(times).reduce(
      (n, [kind, list]) => n + (/(action|write)$/.test(kind) ? list.length : 0),
      0,
    ) / elapsed,
  ),
  requestsPerSecond: Math.round(count / elapsed),
  kilobytesPerSecond: Math.round(bytes / elapsed / 1024),
}
for (const [kind, list] of [['all', Object.values(times).flat()], ...Object.entries(times), ['sync', sync]])
  summary[kind] = { n: list.length, p50: at(list, 0.5), p95: at(list, 0.95), p99: at(list, 0.99) }
console.log(JSON.stringify({ clients: all.length, ...summary, errors }, null, 1))
all.forEach((c) => c.stream.destroy())
process.exit(0)
