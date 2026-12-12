import { randomBytes, scryptSync, createCipheriv, createDecipheriv } from 'node:crypto'
import { readFileSync, createReadStream, openSync, readSync, closeSync, statSync } from 'node:fs'
import { pipeline } from 'node:stream/promises'
const secret = readFileSync(process.env.BACKUP_KEY_FILE)
if (secret.length < 24) throw Error('Use a random backup passphrase with at least 24 bytes')
const derive = (salt) => scryptSync(secret, salt, 32, { N: 65536, maxmem: 128 * 1024 * 1024 })
if (process.argv[2] === 'encrypt') {
  const salt = randomBytes(16),
    iv = randomBytes(12),
    cipher = createCipheriv('aes-256-gcm', derive(salt), iv)
  process.stdout.write(Buffer.concat([salt, iv]))
  await pipeline(process.stdin, cipher, process.stdout, { end: false })
  process.stdout.end(cipher.getAuthTag())
} else if (process.argv[2] === 'decrypt') {
  const path = process.argv[3],
    size = statSync(path).size
  const file = openSync(path, 'r'),
    header = Buffer.alloc(28),
    tag = Buffer.alloc(16)
  readSync(file, header, 0, 28, 0)
  readSync(file, tag, 0, 16, size - 16)
  closeSync(file)
  const decipher = createDecipheriv('aes-256-gcm', derive(header.subarray(0, 16)), header.subarray(16))
  decipher.setAuthTag(tag)
  await pipeline(createReadStream(path, { start: 28, end: size - 17 }), decipher, process.stdout)
} else throw Error('Expected encrypt or decrypt')
