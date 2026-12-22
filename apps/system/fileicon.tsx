import { memo, useEffect, useRef, useState } from 'react'
import { Icon } from '../../packages/ui/icons.tsx'
import { systemFolders, type Item } from '../../packages/contracts/index.ts'
import { ext, isImage, isMedia } from '../../packages/files/index.ts'
import { load } from './files.ts'
const drawings = new Map<string, string>()
/** A folder shows many of these: the first of a kind is drawn, the others are one picture instead of 20 shapes. */
const Drawing = memo(function Drawing({ id, size }: { id: string; size: number }) {
  const box = useRef<HTMLSpanElement>(null),
    url = drawings.get(id)
  useEffect(() => {
    const svg = box.current?.firstElementChild
    if (svg && !drawings.has(id))
      drawings.set(
        id,
        'data:image/svg+xml,' +
          encodeURIComponent(svg.outerHTML.replace('<svg', '<svg xmlns="http://www.w3.org/2000/svg"')),
      )
  }, [id])
  return url ? (
    <img className="icon" src={url} width={size} height={size} alt="" draggable={false} />
  ) : (
    <span className="drawing" ref={box}>
      <Icon id={id} size={size} />
    </span>
  )
})
export function FileIcon({ item: i, size }: { item: Item; size: number }) {
  return (
    <Drawing
      id={
        i.folder
          ? systemFolders.includes(i.id)
            ? i.id
            : 'folder'
          : isImage(i.name)
            ? 'viewer'
            : isMedia(i.name)
              ? 'player'
              : ext(i.name) === '.bosapp'
                ? 'store'
                : ext(i.name) === '.zip'
                  ? 'archive'
                  : 'file'
      }
      size={size}
    />
  )
}
// Small copies of images by document and version. The originals can have 16 MB each, so two at a time are loaded and only
// for rows that are still on screen when it is their turn. An empty string stands for an unreadable image.
const thumbs = new Map<string, string>(),
  kept = 400
type Job = { item: Item; signal: AbortSignal; done: (url: string) => void }
let waiting: Job[] = [],
  running = 0
const name = (i: Item) => i.id + ':' + i.rev
async function shrink(blob: Blob) {
  const image = await createImageBitmap(blob)
  try {
    const scale = Math.min(1, 208 / Math.max(image.width, image.height)),
      canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(image.width * scale))
    canvas.height = Math.max(1, Math.round(image.height * scale))
    const pen = canvas.getContext('2d')!
    pen.imageSmoothingQuality = 'high'
    pen.drawImage(image, 0, 0, canvas.width, canvas.height)
    return await new Promise<Blob | null>((done) => canvas.toBlob(done, 'image/webp', 0.8))
  } finally {
    image.close()
  }
}
async function work() {
  waiting = waiting.filter((job) => !job.signal.aborted)
  // The newest first: after fast scrolling these are the ones on screen
  const job = running < 2 ? waiting.pop() : undefined
  if (!job) return
  running++
  const key = name(job.item)
  try {
    if (!thumbs.has(key)) {
      const blob = await load(job.item, job.signal)
      const small = await shrink(blob).catch(() => null)
      thumbs.set(key, small ? URL.createObjectURL(small) : '')
    }
    job.done(thumbs.get(key)!)
  } catch {
    // Left the screen or no connection: the next time it is shown it is asked for again
  } finally {
    running--
    void work()
  }
}
function thumb(key: string) {
  const url = thumbs.get(key)
  if (url === undefined) return
  thumbs.delete(key)
  thumbs.set(key, url)
  for (const [old, link] of thumbs) {
    if (thumbs.size <= kept) break
    if (link) URL.revokeObjectURL(link)
    thumbs.delete(old)
  }
  return url
}
export const Thumb = memo(function Thumb({ item, size }: { item: Item; size: number }) {
  const [url, show] = useState(() => thumb(name(item)))
  useEffect(() => {
    const known = thumb(name(item))
    show(known)
    if (known !== undefined) return
    const control = new AbortController()
    waiting.push({ item, signal: control.signal, done: (url) => !control.signal.aborted && show(url) })
    void work()
    return () => control.abort()
  }, [name(item)])
  return url ? (
    <img className="thumb" src={url} alt="" draggable={false} />
  ) : (
    <FileIcon item={item} size={size} />
  )
})
