import { memo, useId } from 'react'
import {
  Settings,
  Recycle,
  Image,
  Music,
  Video,
  FileText,
  ArrowDown,
  Cloud,
  ShoppingBag,
  Globe2,
  Terminal,
  Shield,
  Clock3,
  CalendarDays,
  Layers3,
  FileArchive,
} from 'lucide-react'
const paths: Record<string, typeof Image> = {
  pictures: Image,
  music: Music,
  videos: Video,
  downloads: ArrowDown,
  documents: FileText,
}
const yellow = [
  ['#ffdb63', '#ffb414', '#e6900a'],
  ['#ffed8c', '#ffce43', '#ffac16'],
]
export const Icon = memo(function Icon({ id, size = 28, src }: { id: string; size?: number; src?: string }) {
  const gid = useId().replaceAll(':', '')
  if (src) return <img src={src} width={size} height={size} className="icon" alt="" />
  const gradient = (n: number) => 'url(#' + gid + n + ')'
  const a = gradient(0),
    b = gradient(1),
    c = gradient(2)
  const blue = ['#53dcff', '#1487ee', '#164bcb']
  const palettes: Record<string, string[]> = {
    music: ['#ff9db4', '#fb3b68', '#c31458'],
    pictures: ['#d29fff', '#9154ef', '#6620ba'],
    downloads: ['#80ecd0', '#10bc94', '#00887e'],
    videos: ['#ffa585', '#fb584c', '#df2b5d'],
    desktop: blue,
    documents: blue,
  }
  const tint = palettes[id] || blue
  const Folder = paths[id]
  let art
  const gl = (G: typeof Image, color: string, s = 36) => (
    <G x={32 - s / 2} y={32 - s / 2} width={s} height={s} color={color} strokeWidth={2.3} />
  )
  const folder = [
    'explorer',
    'folder',
    'documents',
    'music',
    'pictures',
    'videos',
    'downloads',
    'desktop',
  ].includes(id)
  if (folder)
    art = (
      <>
        <path fill={b} d="M3 15Q3 9 9 9H23Q26 9 29 12L34 16H56Q61 16 61 22V49Q61 54 56 54H9Q3 54 3 49Z" />
        <path fill="#ffedb1" d="M4 21H60V44H4Z" />
        <rect x="7" y="24" width="50" height="22" rx="3" fill="#fff" />
        <path fill={c} d="M3 26H28Q32 26 34 23L39 19H58Q62 19 62 23L60 50Q60 55 55 55H9Q4 55 4 50Z" />
        {id === 'explorer' ? (
          <>
            <path fill={a} d="M4 39Q32 46 60 39V51Q60 56 55 56H9Q4 56 4 51Z" />
            <rect x="23" y="41" width="18" height="6" rx="3" fill="#fff" />
          </>
        ) : Folder ? (
          <g transform="translate(12 12)">
            <circle cx="32" cy="32" r="18" fill={a} />
            {gl(Folder, 'white', 21)}
          </g>
        ) : null}
      </>
    )
  else if (id === 'pc' || id === 'home')
    art = (
      <>
        <rect x="24" y="43" width="16" height="10" fill="#95a5c1" />
        <rect x="15" y="51" width="34" height="4" rx="2" fill="#d1deea" />
        <rect x="2" y="8" width="60" height="40" rx="4" fill="#c4d9ec" />
        <rect x="4" y="10" width="56" height="34" rx="2" fill={a} />
        <path d="M5 43L27 22L36 33L47 23L60 39V43Z" fill="#1c55c6" />
        <path d="M30 43L46 26L60 42V43Z" fill="#0087ec" />
      </>
    )
  else if (id === 'trash')
    art = (
      <>
        <path d="M10 12L15 55Q32 62 49 55L54 12Z" fill="#e3f5ff" stroke="#96b3ce" strokeWidth="2" />
        <ellipse cx="32" cy="11" rx="23" ry="6" fill="#a6c7df" stroke="white" strokeWidth="3" />
        <g transform="translate(0 4)">{gl(Recycle, '#2089d9', 26)}</g>
      </>
    )
  else if (id === 'settings')
    art = (
      <>
        <Settings x="1" y="1" width="62" height="62" color="#899bb4" fill="#dce4ee" strokeWidth="1.2" />
        <circle cx="32" cy="32" r="13" fill="#535f78" />
        <circle cx="32" cy="32" r="9" fill={a} />
      </>
    )
  else if (id === 'store')
    art = (
      <>
        <path d="M21 20V16a11 11 0 0 1 22 0V20" stroke="#a7bfd4" strokeWidth="5" fill="none" />
        <rect x="6" y="16" width="52" height="43" rx="7" fill={a} />
        <g transform="translate(0 5)">{gl(ShoppingBag, '#fff', 29)}</g>
      </>
    )
  else if (id === 'start')
    art = (
      <>
        {[0, 1, 2, 3].map((i) => (
          <rect
            key={i}
            x={(i % 2) * 30 + 3}
            y={Math.floor(i / 2) * 30 + 3}
            width="27"
            height="27"
            rx="4"
            fill={['#22adff', '#148efa', '#067fed', '#0560d9'][i]}
          />
        ))}
      </>
    )
  else if (id === 'tasks')
    art = (
      <>
        <rect x="3" y="6" width="58" height="52" rx="8" fill="#f6fcff" stroke="#bdd0e4" />
        <rect x="9" y="14" width="46" height="37" rx="3" fill="#c7ecff" />
        <path d="M10 43L20 37L27 20L37 43L46 29L54 35" stroke="#087cea" strokeWidth="4" fill="none" />
      </>
    )
  else if (id === 'calc')
    art = (
      <>
        <rect x="10" y="3" width="44" height="58" rx="7" fill="#43577e" />
        <rect x="15" y="9" width="34" height="13" rx="2" fill="#dbf5ff" />
        {Array.from({ length: 9 }, (_, i) => (
          <rect
            key={i}
            x={15 + (i % 3) * 12}
            y={27 + Math.floor(i / 3) * 10}
            width="10"
            height="8"
            rx="2"
            fill={i % 3 === 2 ? '#36b2ff' : '#b4cade'}
          />
        ))}
      </>
    )
  else if (id === 'editor' || id === 'file')
    art = (
      <>
        <rect x="9" y="5" width="46" height="54" rx="5" fill={a} />
        <rect x="11" y="13" width="42" height="43" rx="3" fill="#f5fcff" />
        {[22, 30, 38, 46].map((y) => (
          <path key={y} d={'M18 ' + y + 'h28'} stroke="#7caed0" strokeWidth="2.5" />
        ))}
        {id === 'editor' && <path d="M41 49L58 20L63 24L46 53L39 56Z" fill="#1640a4" />}
      </>
    )
  else if (id === 'cloud')
    art = <Cloud x="0" y="0" width="64" height="64" color="#5ad3ff" fill={a} strokeWidth="1" />
  else {
    const G =
      (
        {
          browser: Globe2,
          private: Shield,
          viewer: Image,
          player: Music,
          terminal: Terminal,
          clock: Clock3,
          calendar: CalendarDays,
          space: Layers3,
          capture: Video,
          archive: FileArchive,
        } as Record<string, typeof Image>
      )[id] || Layers3
    art = (
      <>
        <rect
          x="4"
          y="4"
          width="56"
          height="56"
          rx={id === 'browser' ? 28 : 12}
          fill={id === 'terminal' ? '#192331' : a}
          stroke={id === 'terminal' ? '#66758c' : undefined}
          strokeWidth="2"
        />
        {gl(G, 'white', 39)}
      </>
    )
  }
  return (
    <svg className="icon" aria-hidden="true" width={size} height={size} viewBox="0 0 64 64">
      <defs>
        {[tint, ...(folder ? yellow : [])].map((colors, i) => (
          <linearGradient id={gid + i} key={i} x2=".35" y2="1">
            {colors.map((v, n) => (
              <stop key={n} offset={n / 2} stopColor={v} />
            ))}
          </linearGradient>
        ))}
      </defs>
      {art}
    </svg>
  )
})
