export type SelectedFile = { handle: string; name: string }
export type WriteOptions = { ifRevision: number }
export type Saved = { revision: number }
export interface BrowserOS {
  events: {
    /** Returns the function that removes the listener. Theme and visibility come at once. */
    on(event: 'file', fn: (file: SelectedFile) => void): () => void
    on(event: 'theme', fn: (value: 'light' | 'dark') => void): () => void
    on(event: 'visibility' | 'activate', fn: (value: boolean) => void): () => void
  }
  window: {
    setTitle(title: string): Promise<void>
    setDirty(dirty: boolean): Promise<void>
    close(): Promise<void>
  }
  draft: {
    /** Unsaved work of this window from before a reload or restart, otherwise null. */
    get(): Promise<string | null>
    /**
     * Call on every change. `read` is called at most once a second and returns everything needed to go on.
     * Marks the window as unsaved. `setDirty(false)` and closing the window delete the draft.
     */
    keep(read: () => string): Promise<void>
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
    saveAs(name: string, data: string | ArrayBuffer): Promise<SelectedFile | { id: string; rev: number }>
  }
  clipboard: { writeText(text: string): Promise<void> }
  notifications: { show(text: string): Promise<void> }
  services: { request(name: string): Promise<{ text: string }> }
}
export const os: BrowserOS
