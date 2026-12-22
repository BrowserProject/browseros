import { memo, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type Ref } from 'react'
import { Check } from 'lucide-react'
import type { Item } from '../../packages/contracts/index.ts'
import { formatSize, isImage } from '../../packages/files/index.ts'
import { FileIcon, Thumb } from './fileicon.tsx'
import { coarse } from './files.ts'
const gap = 6,
  // Rows that are kept above and below the visible part, and the step in which the part moves
  extra = 6,
  step = 4
export type FileListHandle = { focus: () => void; reveal: (at: number) => void; columns: () => number }
type Look = { grid: boolean; picking: boolean; time: Intl.DateTimeFormat; drag: boolean }
const Entry = memo(function Entry({
  item: i,
  id,
  at,
  all,
  on,
  active,
  faded,
  over,
  place,
  look,
}: {
  item: Item
  id: string
  at: number
  all: number
  on: boolean
  active: boolean
  faded: boolean
  over: boolean
  place?: string
  look: Look
}) {
  const when = look.time.format(i.time),
    size = !i.folder && formatSize(i.size)
  return (
    <div
      id={id}
      data-file={i.id}
      role="option"
      aria-selected={on}
      aria-label={[i.name, !look.grid && when, !look.grid && size, i.folder && 'Ordner']
        .filter(Boolean)
        .join(', ')}
      aria-posinset={at + 1}
      aria-setsize={all}
      draggable={look.drag}
      title={place ? place + ' / ' + i.name : i.name}
      className={
        'file' +
        (on ? ' selected' : '') +
        (active ? ' current' : '') +
        (faded ? ' faded' : '') +
        (over ? ' over' : '')
      }
    >
      <span>
        {look.picking && <b className="tick">{on && <Check />}</b>}
        {look.grid && isImage(i.name) ? (
          <Thumb key={i.rev} item={i} size={52} />
        ) : (
          <FileIcon item={i} size={look.grid ? 52 : 22} />
        )}
        <span className="name">{i.name}</span>
      </span>
      {/* Spaces keep the columns apart for whoever hears them */}
      {!look.grid && (
        <>
          {' '}
          <span>{when}</span> <span>{size}</span>
        </>
      )}
    </div>
  )
})
/** Only the visible part of a folder is in the document. Events are handled by the surrounding `.fileArea`. */
export const FileList = memo(function FileList({
  files,
  label,
  prefix,
  selected,
  active,
  cut,
  over,
  place,
  grid,
  picking,
  time,
  ref,
}: {
  files: Item[]
  label: string
  prefix: string
  selected: Set<string>
  active: string
  cut?: Set<string>
  over: string
  place?: (i: Item) => string
  ref: Ref<FileListHandle>
} & Omit<Look, 'drag'>) {
  const box = useRef<HTMLDivElement>(null)
  const [view, set] = useState({ columns: 1, first: 0, last: 40 })
  const [touch] = useState(coarse),
    tall = grid ? 108 + gap : touch ? 44 : 30
  const measure = useRef(() => {})
  measure.current = () => {
    const el = box.current!,
      area = el.parentElement!
    const columns = grid ? Math.max(1, Math.floor((el.clientWidth + gap) / (108 + gap))) : 1
    const top = (area.scrollTop - el.offsetTop) / tall
    const first = Math.max(0, Math.floor((top - extra) / step) * step),
      last = Math.max(step, Math.ceil((top + area.clientHeight / tall + extra) / step) * step)
    set((v) => (v.columns === columns && v.first === first && v.last === last ? v : { columns, first, last }))
  }
  // Not on every change of the files: reading sizes lays out the page, and a list that got shorter scrolls anyway
  useLayoutEffect(() => measure.current(), [grid])
  useLayoutEffect(() => {
    const area = box.current!.parentElement!,
      update = () => measure.current()
    area.addEventListener('scroll', update, { passive: true })
    const observer = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(update)
    observer?.observe(area)
    return () => {
      area.removeEventListener('scroll', update)
      observer?.disconnect()
    }
  }, [])
  useImperativeHandle(ref, () => ({
    focus: () => box.current?.focus({ preventScroll: true }),
    columns: () => view.columns,
    reveal(at) {
      const el = box.current!,
        area = el.parentElement!,
        top = el.offsetTop + Math.floor(at / view.columns) * tall
      if (top < area.scrollTop) area.scrollTop = at < view.columns ? 0 : top - 4
      else if (top + tall > area.scrollTop + area.clientHeight)
        area.scrollTop = top + tall - area.clientHeight + 4
      measure.current()
    },
  }))
  const look = useMemo(() => ({ grid, picking, time, drag: !touch }), [grid, picking, time, touch])
  const rows = Math.ceil(files.length / view.columns),
    first = Math.min(view.first, Math.max(0, Math.floor((rows - 1) / step) * step))
  const shown = files.slice(first * view.columns, view.last * view.columns),
    pool = Math.max(1, view.last - first) * view.columns
  return (
    <div
      ref={box}
      className={(grid ? 'files' : 'details') + (picking ? ' picking' : '')}
      role="listbox"
      aria-label={label}
      aria-multiselectable
      aria-activedescendant={shown.some((i) => i.id === active) ? prefix + active : undefined}
      tabIndex={0}
      style={{
        height: rows * tall,
        paddingTop: first * tall,
        gridAutoRows: grid ? tall - gap : tall,
        gridTemplateColumns: 'repeat(' + view.columns + ', minmax(0, 1fr))',
      }}
    >
      {shown.map((i, n) => (
        <Entry
          // By place and not by file: rows that leave are used again for those that appear
          key={(first * view.columns + n) % pool}
          item={i}
          id={prefix + i.id}
          at={first * view.columns + n}
          all={files.length}
          on={selected.has(i.id)}
          active={active === i.id}
          faded={!!cut?.has(i.id)}
          over={over === i.id}
          place={place?.(i)}
          look={look}
        />
      ))}
    </div>
  )
})
