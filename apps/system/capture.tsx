import { useEffect, useRef, useState } from 'react'
import { MonitorPlay, Square } from 'lucide-react'
import { useOS, type Props } from '../desktop/model.tsx'
import { formatSize } from '../../packages/files/index.ts'
import { maxFile } from '../../packages/contracts/index.ts'
import { plain, write } from './files.ts'
const formats = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm', 'video/mp4']
function supported() {
  if (typeof navigator.mediaDevices?.getDisplayMedia !== 'function')
    return 'Dieser Browser kann den Bildschirm nicht aufnehmen. Auf Telefonen und Tablets ist das allgemein nicht möglich, am Computer mit aktuellen Versionen von Chrome, Edge, Firefox und Safari.'
  if (typeof MediaRecorder === 'undefined' || !formats.some((f) => MediaRecorder.isTypeSupported(f)))
    return 'Dieser Browser kann keine Videos aufzeichnen.'
}
const clock = (s: number) => Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0')
export function Capture({ p }: Props) {
  const os = useOS(),
    recorder = useRef<MediaRecorder>(null),
    video = useRef<HTMLVideoElement>(null)
  const [status, set] = useState<'idle' | 'asking' | 'active' | 'stopped' | 'saving'>('idle'),
    [clip, save] = useState<{ blob: Blob; url: string; name: string }>(),
    [error, fail] = useState(''),
    [meter, count] = useState({ seconds: 0, bytes: 0 })
  const [missing] = useState(supported)
  useEffect(
    () => () => {
      const r = recorder.current
      if (r) {
        r.onstop = r.ondataavailable = null
        if (r.state !== 'inactive') r.stop()
        r.stream.getTracks().forEach((t) => t.stop())
      }
    },
    [],
  )
  useEffect(
    () => () => {
      if (clip) URL.revokeObjectURL(clip.url)
    },
    [clip],
  )
  async function start() {
    fail('')
    set('asking')
    let stream: MediaStream
    try {
      stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false })
    } catch (e) {
      set('idle')
      fail(
        (e as Error).name === 'NotAllowedError' || (e as Error).name === 'AbortError'
          ? 'Der Browser hat keine Freigabe erhalten. Starte die Aufnahme erneut und wähle aus, was zu sehen sein soll. Unter macOS braucht der Browser außerdem das Recht zur Bildschirmaufnahme.'
          : 'Die Aufnahme ließ sich nicht starten.',
      )
      return
    }
    const end = () => stream.getTracks().forEach((t) => t.stop())
    if (!video.current) return end()
    try {
      const mimeType = formats.find((f) => MediaRecorder.isTypeSupported(f)),
        r = new MediaRecorder(stream, { mimeType, videoBitsPerSecond: 1200000 })
      recorder.current = r
      const parts: Blob[] = [],
        began = Date.now()
      let bytes = 0,
        full = false
      r.ondataavailable = (e) => {
        // A gap would make the rest unreadable: after the first part that does not fit none is added
        full ||= bytes + e.data.size > maxFile
        if (!full) {
          parts.push(e.data)
          bytes += e.data.size
          count({ seconds: Math.round((Date.now() - began) / 1000), bytes })
        }
        if ((full || bytes > maxFile - 1048576) && r.state === 'recording') r.stop()
      }
      r.onerror = () => fail('Die Aufnahme wurde unterbrochen.')
      r.onstop = () => {
        end()
        const type = r.mimeType.split(';')[0] || 'video/webm',
          blob = new Blob(parts, { type })
        if (video.current) video.current.srcObject = null
        if (!blob.size) {
          set('idle')
          fail('Die Aufnahme ist leer.')
          os.patch(p.pid, { dirty: false })
          return
        }
        const day = new Date(began).toLocaleString('sv').slice(0, 16).replace(':', '.')
        save({
          blob,
          url: URL.createObjectURL(blob),
          name: 'Aufnahme ' + day + (type === 'video/mp4' ? '.mp4' : '.webm'),
        })
        set('stopped')
      }
      video.current.srcObject = stream
      r.start(500)
      count({ seconds: 0, bytes: 0 })
      set('active')
      os.patch(p.pid, { dirty: true })
    } catch {
      end()
      video.current.srcObject = null
      set('idle')
      fail('Die Aufnahme ließ sich nicht starten.')
    }
  }
  function clear() {
    save(undefined)
    set('idle')
    os.patch(p.pid, { dirty: false })
  }
  async function keep() {
    set('saving')
    fail('')
    try {
      const r = await write(os, { type: 'write', name: clip!.name, parent: 'videos' }, clip!.blob)
      clear()
      os.notify(
        r.queued ? 'Offline vorgemerkt, wird bei Verbindung gespeichert' : 'Unter Videos gespeichert',
        true,
      )
    } catch (e) {
      set('stopped')
      fail('Nicht gespeichert: ' + plain(e))
    }
  }
  async function discard() {
    if (
      await os.ask({
        title: 'Aufnahme verwerfen?',
        message: 'Sie ist noch nicht gespeichert.',
        ok: 'Verwerfen',
        danger: true,
      })
    )
      clear()
  }
  if (missing)
    return (
      <div className="scroll pad fill">
        <h2>Bildschirmaufnahme</h2>
        <p>{missing}</p>
      </div>
    )
  return (
    <div className="stack pad scroll capture">
      <h2>Bildschirmaufnahme</h2>
      <p>Wähle einen Tab, ein Fenster oder den Bildschirm. Aufnahmen ohne Ton enden bei etwa 15 MB.</p>
      {error && <p role="alert">{error}</p>}
      <video
        className="grow"
        autoPlay={!clip}
        controls={!!clip}
        muted
        playsInline
        aria-label={clip ? 'Fertige Aufnahme' : 'Vorschau'}
        ref={video}
        src={clip?.url}
      />
      <div className="row">
        {status === 'idle' || status === 'asking' ? (
          <button className="primary" disabled={status === 'asking'} onClick={start}>
            <MonitorPlay />
            Aufnahme starten
          </button>
        ) : status === 'active' ? (
          <>
            <button
              className="danger"
              onClick={() => recorder.current?.state === 'recording' && recorder.current.stop()}
            >
              <Square />
              Stopp
            </button>
            <span role="timer">
              {clock(meter.seconds)} · {formatSize(meter.bytes)}
            </span>
          </>
        ) : (
          clip && (
            <>
              <button className="primary" disabled={status === 'saving'} onClick={keep}>
                {formatSize(clip.blob.size)} in Videos speichern
              </button>
              <button disabled={status === 'saving'} onClick={discard}>
                Verwerfen
              </button>
            </>
          )
        )}
      </div>
    </div>
  )
}
