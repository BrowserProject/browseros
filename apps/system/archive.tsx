import { zipSync, Unzip, UnzipInflate } from 'fflate'
import { useOS, type OS, type Props } from '../desktop/model.tsx'
import { readFile } from '../../packages/sync/index.ts'
import { maxFile, type Item } from '../../packages/contracts/index.ts'
import { validName, formatSize } from '../../packages/files/index.ts'
import { useEffect, useState } from 'react'
export async function compress(os: OS, selection: Item[], parent: string) {
  const map: Record<string, Uint8Array> = Object.create(null)
  if (selection.reduce((n, i) => n + i.size, 0) > maxFile) throw Error('Auswahl zu groß')
  for (const i of selection) map[i.name] = new Uint8Array(await (await readFile(i.id)).arrayBuffer())
  const body = new Blob([new Uint8Array(zipSync(map))])
  await os.act({ type: 'write', parent, name: 'Archiv.zip' }, body)
}
export function unpack(bytes: Uint8Array) {
  const entries = new Map<string, Blob>()
  let total = 0
  const reader = new Unzip((entry) => {
    const name = entry.name
    if (!validName(name) || entries.has(name) || entries.size >= 100)
      throw Error('Nur ZIPs mit bis zu 100 Dateien ohne Unterordner werden unterstützt.')
    const parts: Uint8Array<ArrayBuffer>[] = []
    entry.ondata = (err, chunk, end) => {
      if (err) throw err
      total += chunk.length
      if (total > maxFile) throw Error('Entpackte Dateien sind zu groß')
      parts.push(new Uint8Array(chunk))
      if (end) entries.set(name, new Blob(parts))
    }
    entry.start()
  })
  reader.register(UnzipInflate)
  for (let n = 0; n < bytes.length; n += 1024)
    reader.push(bytes.subarray(n, n + 1024), n + 1024 >= bytes.length)
  return entries
}
export function Archive({ p }: Props) {
  const os = useOS()
  const [entries, set] = useState(new Map<string, Blob>())
  const file = os.state.items.find((i) => i.id === p.file)
  useEffect(() => {
    if (file)
      void readFile(file.id)
        .then((b) => b.arrayBuffer())
        .then((b) => set(unpack(new Uint8Array(b))))
  }, [file?.rev])
  return (
    <div className="scroll pad">
      <h2>{file?.name || 'ZIP-Archiv'}</h2>
      {file ? (
        <>
          <button
            disabled={!entries.size}
            onClick={async () => {
              const parent = (
                await os.act({
                  type: 'create',
                  name: file.name.slice(0, -4) || 'Dateien',
                  parent: file.parent,
                  folder: true,
                })
              ).id
              for (const [name, data] of entries) await os.act({ type: 'write', name, parent }, data)
              os.launch({ app: 'explorer', folder: parent })
            }}
          >
            Alle extrahieren
          </button>
          {[...entries].map(([name, data]) => (
            <div className="row card" key={name}>
              <span className="grow">{name}</span>
              {formatSize(data.size)}
            </div>
          ))}
        </>
      ) : (
        <>
          <p>
            Markiere Dateien im Explorer und wähle im Kontextmenü „Als ZIP komprimieren“. Öffne eine ZIP-Datei
            per Doppelklick, um sie zu entpacken.
          </p>
          <button className="primary" onClick={() => os.launch('explorer')}>
            Explorer öffnen
          </button>
        </>
      )}
    </div>
  )
}
