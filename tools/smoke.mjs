// Signs in to a local installation (tools/setup.mjs … --local) through Keycloak, saves a file and reads it.
// node tools/smoke.mjs [write|read]   "read" expects the file of an earlier run, e.g. after a restore.
import https from 'node:https'
import { createHmac, randomBytes } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { parseEnv } from 'node:util'
const mode = process.argv[2] || 'write',
  env = parseEnv(readFileSync('.env', 'utf8')),
  notes = '.data/smoke.json'
const [host, port] = env.HTTPS_BIND.split(':')
const os = 'https://os.' + env.DOMAIN,
  login = 'https://login.' + env.DOMAIN
function ensure(ok, message) {
  if (!ok) throw Error(message)
}
/** Requests with one cookie jar per person; every host name leads to the local proxy. */
function browser() {
  const jar = new Map()
  async function go(url, { method = 'GET', headers = {}, body } = {}) {
    const target = new URL(url)
    const cookies = [...jar]
      .filter(([k]) => k.startsWith(target.hostname + ' '))
      .map(([k, v]) => k.split(' ')[1] + '=' + v)
    const response = await new Promise((resolve, reject) => {
      const req = https.request(
        {
          host,
          port,
          method,
          path: target.pathname + target.search,
          servername: target.hostname,
          // Caddy's own authority is unknown to this machine.
          rejectUnauthorized: false,
          headers: {
            host: target.hostname,
            ...(cookies.length ? { cookie: cookies.join('; ') } : {}),
            ...(body ? { 'content-length': Buffer.byteLength(body) } : {}),
            ...headers,
          },
        },
        async (res) => {
          const parts = []
          for await (const part of res) parts.push(part)
          resolve({ url, status: res.statusCode, headers: res.headers, body: Buffer.concat(parts) })
        },
      )
      req.setTimeout(20000, () => req.destroy(Error('Timeout ' + target.hostname + target.pathname)))
      req.on('error', reject)
      req.end(body)
    })
    for (const line of response.headers['set-cookie'] || []) {
      const [, name, value] = /^([^=]+)=([^;]*)/.exec(line)
      if (value && !/max-age=0/i.test(line)) jar.set(target.hostname + ' ' + name, value)
      else jar.delete(target.hostname + ' ' + name)
    }
    if ([301, 302, 303].includes(response.status) && !headers['x-stay'])
      return go(new URL(response.headers.location, url).href)
    return response
  }
  const form = (page, values, id) => {
    const html = page.body.toString()
    const tag = [...html.matchAll(/<form[^>]*>/g)].map((m) => m[0]).find((t) => t.includes('id="' + id + '"'))
    ensure(tag, 'Formular ' + id + ' fehlt: ' + page.url.split('?')[0])
    return go(/action="([^"]+)"/.exec(tag)[1].replaceAll('&amp;', '&'), {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded', origin: login },
      body: new URLSearchParams(values).toString(),
    })
  }
  /** Opens the event stream; `count` is the number of messages so far. */
  function listen() {
    const events = { count: 0 }
    const cookie = [...jar]
      .filter(([k]) => k.startsWith('os.'))
      .map(([k, v]) => k.split(' ')[1] + '=' + v)
      .join('; ')
    https.get(
      {
        host,
        port,
        path: '/api/v1/events',
        servername: 'os.' + env.DOMAIN,
        rejectUnauthorized: false,
        headers: { host: 'os.' + env.DOMAIN, cookie },
      },
      (res) => res.on('data', (part) => (events.count += String(part).split('data: ').length - 1)),
    )
    return events
  }
  return { go, form, listen }
}
/** Code of an authenticator app (RFC 6238). */
function code(secret) {
  const bits = [...secret.replaceAll(' ', '')]
    .map((c) => 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.indexOf(c).toString(2).padStart(5, '0'))
    .join('')
  const key = Buffer.from(bits.match(/.{8}/g).map((b) => parseInt(b, 2)))
  const counter = Buffer.alloc(8)
  counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30000)))
  const mac = createHmac('sha1', key).update(counter).digest(),
    at = mac[19] & 15
  return String((mac.readUInt32BE(at) & 0x7fffffff) % 1000000).padStart(6, '0')
}
async function admin() {
  const { go } = browser()
  const token = await go(login + '/realms/master/protocol/openid-connect/token', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: 'admin-cli',
      grant_type: 'password',
      username: 'admin',
      password: env.KC_PASSWORD,
    }).toString(),
  })
  ensure(token.status === 200, 'Verwaltungskonto: ' + token.status + ' ' + token.body)
  return (path, body) =>
    go(login + '/admin/realms/browseros' + path, {
      method: 'POST',
      headers: {
        authorization: 'Bearer ' + JSON.parse(token.body).access_token,
        'content-type': 'application/json',
      },
      body: JSON.stringify(body),
    })
}
async function signIn(user) {
  const session = browser()
  let page = await session.go(os + '/api/v1/login')
  if (user.register) {
    const link = /href="([^"]*\/registration\?[^"]*)"/.exec(page.body)
    ensure(link, 'Registrierung ist nicht offen')
    page = await session.go(new URL(link[1].replaceAll('&amp;', '&'), login).href)
    page = await session.form(
      page,
      {
        username: user.name,
        password: user.password,
        'password-confirm': user.password,
        email: user.name + '@example.org',
        firstName: 'Test',
        lastName: 'Konto',
      },
      'kc-register-form',
    )
    user.register = false
  } else page = await session.form(page, { username: user.name, password: user.password }, 'kc-form-login')
  if (!user.secret) {
    const secret = /name="totpSecret" value="([^"]+)"/.exec(page.body)?.[1]
    ensure(secret, 'Einrichtung des zweiten Faktors fehlt: ' + page.url.split('?')[0])
    const manual = await session.go(page.url + (page.url.includes('?') ? '&' : '?') + 'mode=manual')
    user.secret = /id="kc-totp-secret-key">([^<]+)</.exec(manual.body)?.[1]
    ensure(user.secret, 'Schlüssel des zweiten Faktors fehlt')
    page = await session.form(
      page,
      { totp: code(user.secret), totpSecret: secret, userLabel: 'Test' },
      'kc-totp-settings-form',
    )
  } else {
    // Keycloak accepts every code only once.
    while (code(user.secret) === user.used) await new Promise((resolve) => setTimeout(resolve, 1000))
    page = await session.form(page, { otp: code(user.secret) }, 'kc-otp-login-form')
  }
  user.used = code(user.secret)
  ensure(
    page.url === os + '/' && page.status === 200,
    'Rückkehr zum Desktop: ' + page.status + ' ' + page.url,
  )
  return session
}
const state = async (session) => {
  const r = await session.go(os + '/api/v1/state')
  ensure(r.status === 200, 'Zustand: ' + r.status + ' ' + r.body)
  return JSON.parse(r.body)
}
/** What an update or a restored backup must not change. */
const known = ({ items, settings }) =>
  JSON.stringify([
    settings.accent,
    items.map((i) => [i.id, i.name, i.parent, i.size, i.rev, i.history.length]),
  ])
let user
if (mode === 'read') user = JSON.parse(readFileSync(notes, 'utf8'))
else {
  user = {
    name: 'smoke' + randomBytes(4).toString('hex'),
    password: randomBytes(16).toString('hex'),
    content: randomBytes(40000).toString('hex'),
    register: env.MODE === 'hosted',
  }
  if (!user.register) {
    const r = await (
      await admin()
    )('/users', {
      username: user.name,
      email: user.name + '@example.org',
      firstName: 'Test',
      lastName: 'Konto',
      enabled: true,
      credentials: [{ type: 'password', value: user.password, temporary: false }],
    })
    ensure(r.status === 201, 'Benutzer anlegen: ' + r.status + ' ' + r.body)
  }
}
const session = await signIn(user)
if (mode !== 'read') {
  const events = session.listen()
  const received = async (count) => {
    for (let i = 0; i < 100 && events.count < count; i++) await new Promise((r) => setTimeout(r, 50))
    ensure(events.count >= count, 'Ereignisse kommen nicht an')
  }
  await received(1)
  const act = async (command, content) => {
    const r = await session.go(os + '/api/v1/action', {
      method: 'POST',
      headers: {
        origin: os,
        'x-browseros': '1',
        'x-request-id': crypto.randomUUID(),
        'content-type': content ? 'application/octet-stream' : 'application/json',
        ...(content && { 'x-command': encodeURIComponent(JSON.stringify(command)) }),
      },
      body: content || JSON.stringify(command),
    })
    ensure(r.status === 200, 'Aktion: ' + r.status + ' ' + r.body)
    return JSON.parse(r.body)
  }
  const file = { type: 'write', name: 'Prüfung.txt', parent: 'documents' },
    first = await act(file, 'Erste Fassung')
  await act({ type: 'write', id: first.id, rev: first.rev }, user.content)
  user.file = first.id
  await received(2)
  const folder = await act({ type: 'create', name: 'Ordner', parent: 'desktop', folder: true })
  for (let i = 0; i < 12; i++)
    await act({ ...file, name: 'Datei ' + i + '.txt', parent: folder.id }, 'Text ' + i)
  await act({ type: 'settings', patch: { accent: '#123456' } })
  user.known = known(await state(session))
  mkdirSync('.data', { recursive: true })
  writeFileSync(notes, JSON.stringify(user), { mode: 0o600 })
}
const current = await state(session)
ensure(current.name === user.name, 'Falsches Konto')
ensure(known(current) === user.known, 'Dateien oder Einstellungen haben sich geändert')
const file = await session.go(os + '/api/v1/file/' + user.file)
ensure(file.body.toString() === user.content, 'Inhalt der Datei stimmt nicht: ' + file.status)
const page = await session.go(os + '/'),
  script = /assets\/[^"]+\.js/.exec(page.body)[0]
const asset = await session.go(os + '/' + script, { headers: { 'accept-encoding': 'br' } })
ensure(asset.headers['content-encoding'] === 'br', 'Skript ist nicht komprimiert')
ensure(/immutable/.test(asset.headers['cache-control']), 'Skript ist nicht dauerhaft im Cache')
const notesApp = current.catalog.find((r) => r.manifest.id === 'org.browserproject.notes')
const app = await session.go('https://apps.' + env.DOMAIN + '/' + notesApp.hash + '/index.html')
ensure(app.status === 200, 'App-Paket: ' + app.status)
const ready = await session.go(os + '/health/ready')
ensure(ready.status === 200, 'Bereitschaft: ' + ready.status)
console.log(env.MODE, mode, 'in Ordnung')
process.exit(0)
