import { randomBytes } from 'node:crypto'
import { mkdirSync, writeFileSync, existsSync } from 'node:fs'
const [mode, name = '', flag] = process.argv.slice(2),
  domain = name.toLowerCase(),
  local = flag === '--local'
function fail(message) {
  console.error(message)
  process.exit(1)
}
if (!['self', 'hosted'].includes(mode) || !domain || (flag && !local))
  fail('Aufruf: node tools/setup.mjs self|hosted example.org [--local]')
if (!/^([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z][a-z0-9-]*[a-z0-9]$/.test(domain))
  fail('Nur die Domain angeben, ohne https:// und ohne Pfad: „' + name + '“')
for (const file of ['compose.yaml', '.env', 'infra/generated'])
  if (existsSync(file) !== (file === 'compose.yaml'))
    fail(
      file === 'compose.yaml'
        ? 'Bitte im Verzeichnis mit compose.yaml ausführen.'
        : file +
            ' gibt es schon. Das Setup ändert keine bestehende Installation, sonst passen die Zugangsdaten nicht mehr zu den Daten.',
    )
const secret = () => randomBytes(32).toString('hex')
const key = secret(),
  s3 = secret()
mkdirSync('infra/generated', { recursive: true, mode: 0o700 })
const env = {
  MODE: mode,
  DOMAIN: domain,
  POSTGRES_PASSWORD: secret(),
  KC_PASSWORD: secret(),
  OIDC_SECRET: key,
  SIGNING_KEY: secret(),
  AWS_SECRET_ACCESS_KEY: s3,
  REVIEWERS: '',
  GATEWAY_SECRET: secret(),
  SERVICES: '[]',
  TS_AUTHKEY: '',
  ENGINE: 'off',
  // Reachable from this machine only, with certificates of Caddy's own authority.
  ...(local
    ? {
        COMPOSE_FILE: 'compose.yaml:infra/local.yaml',
        HTTP_BIND: '127.0.0.1:18080',
        HTTPS_BIND: '127.0.0.1:18443',
        TLS: 'tls internal',
      }
    : {}),
}
writeFileSync(
  '.env',
  Object.entries(env)
    .map(([k, v]) => k + "='" + v + "'")
    .join('\n') + '\n',
  { mode: 0o600 },
)
const write = (name, data) =>
  writeFileSync('infra/generated/' + name + '.json', JSON.stringify(data), { mode: 0o644 })
write('realm', {
  realm: 'browseros',
  enabled: true,
  registrationAllowed: mode === 'hosted',
  bruteForceProtected: true,
  resetPasswordAllowed: false,
  passwordPolicy: 'length(10) and notUsername',
  requiredActions: [
    {
      alias: 'CONFIGURE_TOTP',
      name: 'Configure OTP',
      providerId: 'CONFIGURE_TOTP',
      enabled: true,
      defaultAction: true,
      priority: 10,
    },
  ],
  clients: [
    {
      clientId: 'desktop',
      secret: key,
      enabled: true,
      standardFlowEnabled: true,
      publicClient: false,
      directAccessGrantsEnabled: false,
      redirectUris: ['https://os.' + domain + '/api/v1/callback'],
      attributes: { 'pkce.code.challenge.method': 'S256' },
    },
  ],
})
write('s3', {
  identities: [
    {
      name: 'browseros',
      credentials: [{ accessKey: 'browseros', secretKey: s3 }],
      actions: ['Admin', 'Read', 'List', 'Write', 'Tagging'],
    },
  ],
})
console.log('Konfiguration in .env und infra/generated angelegt. Zugangsdaten sicher verwahren.')
