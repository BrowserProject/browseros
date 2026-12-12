export type SelectedFile = { handle: string; name: string }
export type WriteOptions = { ifRevision: number }
export type Saved = { revision: number }
export interface BrowserOS {
  events: {
    on(event: 'file', fn: (file: SelectedFile) => void): void
    on(event: 'theme' | 'visibility' | 'activate', fn: (value: unknown) => void): void
  }
  window: {
    setTitle(title: string): Promise<void>
    setDirty(dirty: boolean): Promise<void>
    close(): Promise<void>
  }
  storage: {
    get(key: string): Promise<string | null>
    set(key: string, value: string): Promise<unknown>
    remove(key: string): Promise<unknown>
  }
  files: {
    open(options?: { extensions?: string[] }): Promise<SelectedFile>
    readText(handle: string): Promise<{ text: string; revision: number }>
    read(handle: string): Promise<{ bytes: ArrayBuffer; revision: number }>
    writeText(handle: string, text: string, options: WriteOptions): Promise<Saved>
    write(handle: string, bytes: ArrayBuffer, options: WriteOptions): Promise<Saved>
    saveAs(name: string, text: string): Promise<SelectedFile | { id: string; rev: number }>
  }
  clipboard: { writeText(text: string): Promise<void> }
  notifications: { show(text: string): Promise<void> }
  services: { request(name: string): Promise<{ text: string }> }
}
export const os: BrowserOS
