import { useEffect, useRef, useState } from 'react'
import { Download, ZoomIn, ZoomOut, RotateCw } from 'lucide-react'
import { useOS, type Props } from '../desktop/model.tsx'
import { formatSize, isImage, isMedia, mediaType } from '../../packages/files/index.ts'
import type { Item } from '../../packages/contracts/index.ts'
import { fileUrl, load, plain } from './files.ts'
export function Viewer({ p }: Props) {
  const os = useOS(),
    file = os.state.items.find((i) => i.id === p.file),
    app = p.app === 'player' ? 'Medienplayer' : 'Fotos'
  useEffect(() => {
    if (file) os.patch(p.pid, { title: file.name + ' – ' + app })
  }, [file?.name])
  if (!file)
    return (
      <div className="empty">
        {p.file ? (
          <p role="alert">Die Datei ist nicht mehr vorhanden.</p>
        ) : (
          <p>
            {p.app === 'player' ? 'Noch keine Musik und kein Video geöffnet.' : 'Noch kein Bild geöffnet.'}
          </p>
        )}
        <button className="primary" onClick={() => os.launch('explorer')}>
          Datei im Explorer auswählen
        </button>
      </div>
    )
  return isMedia(file.name) ? (
    <Player key={file.id + file.rev} file={file} />
  ) : (
    <Picture key={file.id + file.rev} file={file} />
  )
}
function Head({ file, children }: { file: Item; children?: React.ReactNode }) {
  return (
    <div className="tools row" role="toolbar" aria-label="Ansicht">
      <span className="name grow" title={file.name}>
        {file.name} · {formatSize(file.size)}
      </span>
      {children}
      <a title="Herunterladen" href={fileUrl(file)} download={file.name}>
        <Download />
      </a>
    </div>
  )
}
function Player({ file }: { file: Item }) {
  const { state } = useOS(),
    { volume, mute } = state.settings
  const media = useRef<HTMLVideoElement>(null)
  const [url, show] = useState(''),
    [error, fail] = useState('')
  const type = mediaType(file.name)
  // From memory with its real type: Safari plays neither application/octet-stream nor a source without ranges
  useEffect(() => {
    const control = new AbortController()
    let link = ''
    load(file, control.signal)
      .then((blob) => {
        if (control.signal.aborted) return
        link = URL.createObjectURL(new Blob([blob], { type }))
        show(link)
      })
      .catch((e) => !control.signal.aborted && fail(plain(e)))
    return () => {
      control.abort()
      if (link) URL.revokeObjectURL(link)
    }
  }, [])
  useEffect(() => {
    if (media.current) media.current.volume = volume / 100
  }, [volume, url])
  const Media = type.startsWith('audio') ? 'audio' : 'video'
  return (
    <div className="stack">
      <Head file={file} />
      <div className="media grow">
        {error ? (
          <p role="alert">{error}</p>
        ) : !url ? (
          <p role="status">Lädt …</p>
        ) : (
          <Media
            controls
            playsInline
            ref={media}
            src={url}
            muted={mute}
            aria-label={file.name}
            onError={() =>
              fail('Die Datei ist beschädigt oder dieser Browser kann ihr Format nicht abspielen.')
            }
            // Recordings of a browser have no length until somebody has looked for their end
            onLoadedMetadata={(e) => {
              const el = e.currentTarget
              if (el.duration !== Infinity) return
              el.ontimeupdate = () => {
                el.ontimeupdate = null
                el.currentTime = 0
              }
              el.currentTime = 1e7
            }}
          />
        )}
      </div>
    </div>
  )
}
function Picture({ file }: { file: Item }) {
  const os = useOS()
  const [zoom, scale] = useState(1),
    [angle, rotate] = useState(0),
    [error, fail] = useState(!isImage(file.name)),
    [size, set] = useState<[number, number]>(),
    [room, fit] = useState<[number, number]>([0, 0])
  const area = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const el = area.current!,
      update = () => fit([el.clientWidth, el.clientHeight]),
      observer = new ResizeObserver(update)
    observer.observe(el)
    return () => observer.disconnect()
  }, [])
  const turned = angle % 180 !== 0
  const [w, h] = size || [0, 0],
    whole = Math.min(1, room[0] / ((turned ? h : w) || 1), room[1] / ((turned ? w : h) || 1)) * zoom
  const change = (by: number) => scale(Math.min(8, Math.max(0.25, zoom * by)))
  return (
    <div
      className="stack"
      tabIndex={-1}
      onKeyDown={(e) => {
        if (e.ctrlKey || e.metaKey || e.altKey) return
        if (e.key === '+') change(1.25)
        if (e.key === '-') change(0.8)
        if (e.key === '0') scale(1)
        if (e.key?.toLowerCase() === 'r') rotate(angle + 90)
      }}
    >
      <Head file={file}>
        <button title="Verkleinern" disabled={error} onClick={() => change(0.8)}>
          <ZoomOut />
        </button>
        <button title="Einpassen" disabled={error} onClick={() => scale(1)}>
          {Math.round(zoom * 100)} %
        </button>
        <button title="Vergrößern" disabled={error} onClick={() => change(1.25)}>
          <ZoomIn />
        </button>
        <button title="Drehen" disabled={error} onClick={() => rotate(angle + 90)}>
          <RotateCw />
        </button>
        <button disabled={error} onClick={() => os.set({ wallpaper: file.id })}>
          Als Hintergrund
        </button>
      </Head>
      <div className="media grow" ref={area} tabIndex={0} aria-label="Bild">
        {error ? (
          <p role="alert">Das Bild ist beschädigt oder dieser Browser kennt sein Format nicht.</p>
        ) : (
          <div
            style={size ? { width: (turned ? h : w) * whole, height: (turned ? w : h) * whole } : undefined}
          >
            <img
              src={fileUrl(file)}
              alt={file.name}
              onLoad={(e) => set([e.currentTarget.naturalWidth, e.currentTarget.naturalHeight])}
              onError={() => fail(true)}
              style={
                size
                  ? {
                      width: w * whole,
                      height: h * whole,
                      transform: 'translate(-50%, -50%) rotate(' + angle + 'deg)',
                    }
                  : { opacity: 0 }
              }
            />
          </div>
        )}
      </div>
    </div>
  )
}
