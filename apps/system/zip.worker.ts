import { pack, unpack } from './zip.ts'
export type Order = { unpack: Blob } | { add: Blob; name: string } | { end: true }
export type Answer = { progress: number } | { result?: unknown } | { error: string }
const answer = (a: Answer) => (self as unknown as Worker).postMessage(a)
let archive: ReturnType<typeof pack> | undefined
self.onmessage = async ({ data }: MessageEvent<Order>) => {
  try {
    if ('unpack' in data) {
      const bytes = new Uint8Array(await data.unpack.arrayBuffer())
      answer({ result: unpack(bytes, (progress) => answer({ progress })) })
    } else if ('add' in data) {
      await (archive ??= pack()).add(data.name, data.add)
      answer({})
    } else answer({ result: archive?.end() })
  } catch (e) {
    answer({ error: (e as Error).message })
  }
}
