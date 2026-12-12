import { randomBytes } from 'node:crypto'
import { mkdirSync, writeFileSync, existsSync } from 'node:fs'
const [mode, domain, flag] = process.argv.slice(2),
  local = flag === '--local'
if (!['self', 'hosted'].includes(mode) || !domain || !/^[a-z0-9.-]+\.[a-z]{2,}$/.test(domain))
  throw Error('node tools/setup.mjs self|hosted example.org [--local]')
if (existsSync('.env') || existsSync('infra/generated')) throw Error('Konfiguration existiert bereits')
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
  ...(local ? { HTTP_BIND: '127.0.0.1:18080', HTTPS_BIND: '127.0.0.1:18443', TLS: 'tls internal' } : {}),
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
