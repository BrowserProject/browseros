import { useEffect, useRef, useState } from 'react'
import { MonitorPlay, Square } from 'lucide-react'
import { useOS, type Props } from '../desktop/model.tsx'
import { formatSize } from '../../packages/files/index.ts'
import { maxFile } from '../../packages/contracts/index.ts'
export function Capture({ p }: Props) {
  const os = useOS(),
    recorder = useRef<MediaRecorder>(null),
    video = useRef<HTMLVideoElement>(null)
  const [status, set] = useState<'idle' | 'active' | 'stopped'>('idle'),
    [clip, save] = useState<Blob>()
  useEffect(
    () => () => {
      const r = recorder.current
      if (r) {
        r.onstop = null
        r.stream.getTracks().forEach((t) => t.stop())
      }
    },
    [],
  )
  async function start() {
    const stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false })
    if (!video.current) {
      stream.getTracks().forEach((t) => t.stop())
      return
    }
    try {
      const r = new MediaRecorder(stream, { mimeType: 'video/webm', videoBitsPerSecond: 1200000 })
      recorder.current = r
      const parts: Blob[] = []
      let bytes = 0
      r.ondataavailable = (e) => {
        if (bytes + e.data.size > maxFile) {
          if (r.state === 'recording') r.stop()
          return
        }
        parts.push(e.data)
        bytes += e.data.size
        if (bytes > maxFile - 1048576 && r.state === 'recording') r.stop()
      }
      r.onstop = () => {
        stream.getTracks().forEach((t) => t.stop())
        save(new Blob(parts, { type: r.mimeType }))
        set('stopped')
        os.patch(p.pid, { dirty: true })
      }
      video.current.srcObject = stream
      r.start(500)
      set('active')
      os.patch(p.pid, { dirty: true })
    } catch (e) {
      stream.getTracks().forEach((t) => t.stop())
      throw e
    }
  }
  return (
    <div className="stack pad">
      <h2>Bildschirmaufnahme</h2>
      <p>
        Wähle im Browser einen Tab, ein Fenster oder den Bildschirm. Aufnahmen ohne Ton enden bei etwa 15 MB.
      </p>
      <video
        className="grow"
        autoPlay
        muted
        ref={video}
        style={{ background: '#121724', borderRadius: 8, marginBottom: 16 }}
      />
      {status === 'idle' ? (
        <button className="primary" onClick={start}>
          <MonitorPlay />
          Aufnahme starten
        </button>
      ) : status === 'active' ? (
        <button className="danger" onClick={() => recorder.current?.stop()}>
          <Square />
          Stopp
        </button>
      ) : (
        clip && (
          <button
            className="primary"
            onClick={async () => {
              await os.act({ type: 'write', name: 'Aufnahme.webm', parent: 'videos' }, clip)
              save(undefined)
              set('idle')
              os.patch(p.pid, { dirty: false })
              os.notify('Unter Videos gespeichert')
            }}
          >
            {formatSize(clip.size)} in Videos speichern
          </button>
        )
      )}
    </div>
  )
}
