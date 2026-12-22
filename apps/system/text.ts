export type Text = { text: string; crlf: boolean; bom: boolean; note?: string }
/** Undefined for anything that is not text. */
export function decodeText(bytes: Uint8Array): Text | undefined {
  const [a, b, c] = bytes,
    wide = a === 0xff && b === 0xfe ? 'utf-16le' : a === 0xfe && b === 0xff ? 'utf-16be' : ''
  let text,
    note = wide ? 'Wird beim Speichern in UTF-8 umgewandelt.' : undefined
  if (wide) text = new TextDecoder(wide).decode(bytes)
  else if (bytes.subarray(0, 8192).includes(0)) return
  else
    try {
      text = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
    } catch {
      text = new TextDecoder('windows-1252').decode(bytes)
      note = 'Ältere Textkodierung. Wird beim Speichern in UTF-8 umgewandelt.'
    }
  return { text, note, crlf: text.includes('\r\n'), bom: a === 0xef && b === 0xbb && c === 0xbf }
}
/** Line ends and byte order mark stay as they were in the file. A text field only knows \n. */
export const encodeText = (text: string, { crlf, bom }: Omit<Text, 'text'>) =>
  new Blob([bom ? '\ufeff' : '', crlf ? text.replace(/\r?\n/g, '\r\n') : text])
export function countLines(text: string) {
  let n = 1
  for (let at = text.indexOf('\n'); at >= 0; at = text.indexOf('\n', at + 1)) n++
  return n
}
