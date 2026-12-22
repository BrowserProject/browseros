import { Copy, Scissors, Trash2, FolderOpen, Download, Pencil, Star, RotateCcw } from 'lucide-react'
import { api, ApiError, change, discard, pending, refused, waitingBody } from '../../packages/sync/index.ts'
import { focus, resume, spawn, type Process } from '../../packages/core/index.ts'
import { local } from '../../packages/core/local.ts'
import { ext, isImage, isMedia } from '../../packages/files/index.ts'
import {
  switched,
  systemFolders,
  type Item,
  type Launch,
  type Settings,
  type State,
} from '../../packages/contracts/index.ts'
import {
  askName,
  begin,
  fileUrl,
  halt,
  loadBytes,
  patient,
  plain,
  report,
  working,
  writeAll,
} from '../system/files.ts'
import { mostEngines } from '../../packages/runtime/lite.ts'
import type { createDrafts, Draft } from './drafts.ts'
import { allApps, apps, area, chooseFile, download, installed, label, type Desk } from './model.tsx'
/** Keeps the old object for every field that did not change, so that nothing renders for it. */
function share<T extends object>(old: T, next: T): T {
  const out = { ...next }
  let same = Object.keys(old).length === Object.keys(next).length
  for (const k of Object.keys(next) as (keyof T)[])
    if (old[k] === next[k]) continue
    else if (JSON.stringify(old[k]) === JSON.stringify(next[k])) out[k] = old[k]
    else same = false
  return same ? old : out
}
const available = (state: State, l: Process[]) => {
  const ids = allApps(state)
  return l.filter((p) => ids.includes(p.app) && (!p.service || !!state.installed.private))
}
const size = (state: State, app: string): [number, number] => {
  const [, w, h] = apps[app] || []
  const { width = 720, height = 500 } =
    installed(state).find((r) => r.manifest.id === app)?.manifest.window || {}
  return [w || width, h || height]
}
/** Actions that take many files at once. */
const bulk: Record<string, string> = {
  delete: 'Löschen',
  restore: 'Wiederherstellen',
  purge: 'Endgültig löschen',
  move: 'Verschieben',
  copy: 'Kopieren',
}
/** The windows of the last time, and in any case those with unsaved text. */
function restore(state: State, found: Draft[]): Process[] {
  if (location.hash === '#safe') return []
  let saved: Process[] = []
  try {
    // Earlier versions stored the windows only
    const known = JSON.parse(local.get('layout:' + state.id) || '[]')
    saved = resume(known.windows || known, known.screen || area())
  } catch {
    // Damaged: the text still comes back
  }
  const left = new Map(found.map((d) => [d.key, d]))
  const list: Process[] = saved
    .filter((p) => !p.service)
    .flatMap((p): Process[] => {
      const draft = p.draft ? left.get(p.draft) : undefined
      if (draft?.app === p.app) {
        left.delete(draft.key)
        return [{ ...p, file: draft.file, dirty: true }]
      }
      // Another tab shows this text. Without it the window is of use only for a file.
      return state.settings.restore && (!p.draft || p.file) ? [{ ...p, draft: undefined }] : []
    })
  for (const { key, app, file } of left.values())
    list.push({
      ...spawn({ app, file }, area(), list.length, ...size(state, app)),
      draft: key,
      dirty: true,
    })
  return available(state, list)
}
export function createDesk(
  first: State,
  refresh: () => Promise<void>,
  drafts: ReturnType<typeof createDrafts>,
  found: Draft[] = [],
): Desk {
  const listeners = new Set<() => void>()
  let server = first,
    timer = 0,
    count = 0,
    changed: Partial<Settings>[] = []
  const put = (d: Partial<Desk>) => {
    Object.assign(desk, d)
    for (const f of [...listeners]) f()
  }
  // Scale belongs to this device. Changed settings show at once and fall back when saving fails.
  const show = () => {
    const settings: Settings = Object.assign({}, server.settings, ...changed, { scale: desk.zoom })
    put({ state: { ...server, settings: share(desk.state.settings, settings) } })
  }
  /** One action for any number of items, with a single reload at the end. */
  async function each(op: string, items: Item[], parent?: string) {
    const failed: string[] = [],
      // The server applies a list as a whole or not at all
      size = bulk[op] ? 500 : 1
    async function send(part: Item[]) {
      try {
        const ids = part.map((i) => i.id)
        await patient(() =>
          change(first.id, { type: 'file', op, parent, ...(part.length > 1 ? { ids } : { id: ids[0] }) }),
        )
      } catch (e) {
        if (
          items.length === 1 ||
          !(e instanceof ApiError) ||
          e.status >= 500 ||
          e.status === 401 ||
          e.message === switched
        )
          throw e
        if (part.length === 1) return void failed.push(part[0].name + ' · ' + plain(e))
        // Halves find the refused ones quickly. If everything is refused, it ends here.
        for (const half of [part.slice(0, part.length >> 1), part.slice(part.length >> 1)])
          if (failed.length < 20) await send(half)
          else failed.push(...half.map((i) => i.name))
      }
    }
    put({ busy: desk.busy + 1 })
    try {
      for (let n = 0; n < items.length; n += size) {
        if (bulk[op] && items.length > size)
          put({
            work: bulk[op] + ' · ' + n.toLocaleString('de') + ' von ' + items.length.toLocaleString('de'),
          })
        await send(items.slice(n, n + size))
      }
    } finally {
      put({ busy: desk.busy - 1, work: '' })
      await desk.refresh().catch(() => {})
    }
    await report(desk, 'Nicht ausgeführt:', failed)
  }
  /** Keys of the refused files that may go with the session. Undefined if the user has to stay for now. */
  async function settle(): Promise<string[] | undefined> {
    const { state } = desk,
      // Without IndexedDB nothing can be waiting
      waiting = await pending(state.id).catch(() => [])
    if (!waiting.length) return []
    const files = (await refused(state.id)).map((f) => {
      const { id } = waiting.find(([key]) => key === f.key)?.[1].cmd || ({} as { id?: unknown })
      return { ...f, name: f.name || state.items.find((i) => i.id === id)?.name || 'Datei' }
    })
    if (files.length < waiting.length) {
      desk.notify(
        'Einige Dateien sind noch nicht gesendet. Bitte melde dich ab, sobald die Verbindung steht.',
      )
      return
    }
    const answer = await desk.ask({
      title:
        files.length === 1
          ? 'Eine Datei ist nicht gespeichert'
          : files.length + ' Dateien sind nicht gespeichert',
      message:
        'Der Server hat sie abgelehnt. Nach dem Abmelden sind sie weg.\n\n' +
        files
          .slice(0, 20)
          .map((f) => f.name + ' · ' + f.error)
          .join('\n'),
      choices: [
        ['save', 'Zuerst herunterladen'],
        ['drop', 'Verwerfen und abmelden'],
      ],
      ok: 'Weiter',
    })
    if (!answer) return
    if (answer === 'save') {
      const list: { name: string; data: Blob }[] = []
      for (const f of files)
        list.push({ name: f.name, data: (await waitingBody(state.id, f.key)) || new Blob() })
      const one = list.length === 1,
        url = URL.createObjectURL(
          one ? list[0].data : await (await import('../system/archive.tsx')).pack(list),
        )
      download(url, one ? list[0].name : 'Nicht gespeicherte Dateien.zip')
      setTimeout(() => URL.revokeObjectURL(url), 60000)
      const done = await desk.ask({
        title: 'Download angekommen?',
        message: 'Danach entfernt BrowserOS die Dateien aus diesem Browser.',
        ok: 'Entfernen und abmelden',
        danger: true,
      })
      if (!done) return
    }
    return files.map((f) => f.key)
  }
  const processes = restore(first, found)
  for (const d of found) if (!processes.some((p) => p.draft === d.key)) drafts.free(d.key)
  const desk: Desk = {
    state: first,
    processes,
    workspace: 0,
    busy: 0,
    online: navigator.onLine,
    clip: undefined,
    panel: '',
    toast: '',
    alarm: false,
    work: '',
    // Every field has to be there from the start, see watcher() in model.tsx
    stop: undefined,
    logs: [],
    update: false,
    menus: undefined,
    questions: [],
    preview: undefined,
    expired: false,
    zoom: Number(local.get('zoom:' + first.id)) || 100,
    refresh,
    put,
    watch(f) {
      listeners.add(f)
      return () => listeners.delete(f)
    },
    apply(next) {
      // Another epoch: the server started again from a backup
      if (next.epoch === server.epoch && next.rev < server.rev) return
      const old = server
      server = share(old, next)
      if (server === old) return
      desk.list((l) => {
        const left = available(server, l)
        return left.length === l.length ? l : left
      })
      show()
    },
    show: (panel) => {
      if (panel !== desk.panel) put({ panel })
    },
    list(change) {
      const old = desk.processes,
        processes = change(old)
      if (processes === old) return
      put({ processes })
      // Saved, discarded or closed: the unsaved text has served its purpose.
      for (const { pid, draft } of old)
        if (draft && !processes.some((p) => p.pid === pid && p.draft === draft && p.dirty)) drafts.drop(draft)
    },
    switchTo: (workspace) => put({ workspace }),
    notify(msg, minor = false) {
      put({ logs: [msg, ...desk.logs].slice(0, 50), toast: msg, alarm: !minor })
      clearTimeout(timer)
      timer = window.setTimeout(() => put({ toast: '' }), 3800)
    },
    ask: (d) =>
      new Promise((resolve) => {
        const id = ++count
        const done = (answer: string | null) => {
          put({ questions: desk.questions.filter((q) => q.id !== id) })
          resolve(answer)
        }
        put({ questions: [...desk.questions, { ...d, id, done }] })
      }),
    menu(e, items) {
      e.preventDefault()
      e.stopPropagation()
      const from = document.activeElement
      let { clientX: x, clientY: y } = e
      if (!x && !y && from) {
        // Opened with the keyboard: next to the focused element.
        const r = from.getBoundingClientRect()
        x = r.left + 8
        y = r.bottom
      }
      put({ panel: '', menus: { id: ++count, x, y, items, from } })
    },
    patch: (pid, data) =>
      desk.list((l) =>
        l.some((p) => p.pid === pid && Object.entries(data).some(([k, v]) => p[k as keyof Process] !== v))
          ? l.map((p) => (p.pid === pid ? { ...p, ...data } : p))
          : l,
      ),
    focus(pid) {
      desk.show('')
      desk.list((l) => focus(l, pid))
    },
    async close(pid, force = false) {
      if (
        !force &&
        desk.processes.find((p) => p.pid === pid)?.dirty &&
        !(await desk.ask({
          title: 'Ungespeicherte Änderungen',
          message: 'Änderungen verwerfen und Fenster schließen?',
          ok: 'Verwerfen',
          danger: true,
        }))
      )
        return
      desk.list((l) => l.filter((p) => p.pid !== pid))
    },
    launch(input) {
      const launch: Launch =
        typeof input === 'string'
          ? input === 'trash' || input === 'pc'
            ? { app: 'explorer', folder: input === 'trash' ? 'trash' : 'home' }
            : { app: input }
          : input
      const { app } = launch,
        { state, workspace } = desk
      const instances = installed(state).find((r) => r.manifest.id === app)?.manifest.instances || 'single',
        packaged = !apps[app]
      if (!allApps(state).includes(app)) {
        desk.notify('App nicht installiert')
        return
      }
      desk.show('')
      if (app === 'browser' && !launch.service && !('pid' in launch)) {
        const open = desk.processes.filter((p) => p.app === 'browser'),
          most = mostEngines()
        if (open.length >= most) {
          if (most > 1)
            desk.notify(
              'Mehr als ' + most + ' Browserfenster gehen auf diesem Gerät nicht. Öffne Seiten in einem Tab.',
            )
          const last = open.at(-1)!
          if (last.workspace !== workspace) put({ workspace: last.workspace })
          return desk.focus(last.pid)
        }
      }
      const current = desk.processes.find(
        (p) =>
          p.workspace === workspace &&
          p.app === app &&
          ((packaged && instances !== 'multiple') ||
            (launch.file
              ? p.file === launch.file
              : ['settings', 'store', 'tasks', 'private', 'space'].includes(app))),
      )
      if (current) {
        desk.focus(current.pid)
        if (packaged && launch.file) desk.patch(current.pid, { file: launch.file })
        if (launch.folder && ['settings', 'store'].includes(app))
          desk.patch(current.pid, { folder: launch.folder })
        return
      }
      desk.list((l) => [
        ...l,
        'pid' in launch
          ? (launch as Process)
          : spawn(launch, area(), l.length, ...size(state, app), workspace),
      ])
    },
    open(i, app) {
      if (i.folder) {
        desk.launch({ app: 'explorer', folder: i.id })
        return
      }
      if (!app && ext(i.name) === '.bosapp') {
        void (async () => {
          const bytes = await loadBytes(i)
          const digest = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), (b) =>
            b.toString(16).padStart(2, '0'),
          ).join('')
          const approved = desk.state.catalog.find((r) => r.hash === digest && r.status === 'approved')
          if (!approved) return desk.notify('Dieses Paket hat keine Freigabe im App Store.')
          desk.launch({ app: 'store', folder: approved.manifest.id })
        })()
        return
      }
      const chosen = app || desk.state.settings.defaults[ext(i.name)]
      desk.launch({
        app:
          chosen && allApps(desk.state).includes(chosen)
            ? chosen
            : isImage(i.name)
              ? 'viewer'
              : isMedia(i.name)
                ? 'player'
                : ext(i.name) === '.zip'
                  ? 'archive'
                  : 'editor',
        file: i.id,
      })
      void desk.set({ recent: [i.id, ...desk.state.settings.recent.filter((k) => k !== i.id)].slice(0, 15) })
    },
    async act(cmd, body, options) {
      put({ busy: desk.busy + 1 })
      try {
        const result = await change(first.id, cmd, body, options)
        if (result.conflict) desk.notify('Neuere Version gefunden. Konfliktkopie in Dokumente gespeichert.')
        await desk.refresh()
        return result
      } finally {
        put({ busy: desk.busy - 1 })
      }
    },
    async set(patch) {
      if (patch.scale) {
        local.set('zoom:' + first.id, String(patch.scale))
        desk.zoom = patch.scale
        show()
        return {}
      }
      changed = [...changed, patch]
      show()
      try {
        return await desk.act({ type: 'settings', patch })
      } finally {
        changed = changed.filter((d) => d !== patch)
        show()
      }
    },
    async logout() {
      const { state } = desk
      const refusals = await settle()
      if (!refusals) return
      if (
        working() &&
        !(await desk.ask({
          title: 'Laufende Arbeit abbrechen?',
          message:
            'Es werden noch Dateien hochgeladen, gepackt oder entpackt. Was jetzt noch fehlt, kommt nicht mehr an.',
          ok: 'Abbrechen und abmelden',
          danger: true,
        }))
      )
        return
      if (
        (desk.processes.some((p) => p.dirty) || state.guest) &&
        !(await desk.ask({
          title: state.guest ? 'Gastsitzung beenden?' : 'Änderungen verwerfen?',
          message: state.guest
            ? 'Beim Verlassen geht der Zugriff auf deine Gastdateien verloren.'
            : 'Ungespeicherte Änderungen gehen verloren.',
          ok: 'Fortfahren',
        }))
      )
        return
      await halt()
      for (const key of refusals) await discard(state.id, key)
      local.set('signedOut', '1')
      try {
        await api(state.guest ? 'delete' : 'logout', {})
      } catch (e) {
        // Without a session there is nothing left to end
        if (!(e instanceof ApiError && e.status === 401)) {
          local.remove('signedOut')
          throw e
        }
      }
      await drafts.end(true)
      desk.list((l) => l.map((p) => ({ ...p, dirty: false })))
      location.reload()
    },
    copy: (ids, cut) => put({ clip: { ids, cut } }),
    async paste(parent) {
      const { clip } = desk
      if (!clip) return
      const { ids, cut } = clip
      const wanted = new Set(ids)
      await each(
        cut ? 'move' : 'copy',
        desk.state.items.filter((i) => wanted.has(i.id)),
        parent,
      )
      if (cut) put({ clip: undefined })
    },
    async files(op, items, parent) {
      if (
        op === 'purge' &&
        !(await desk.ask({
          title: 'Endgültig löschen?',
          message: 'Diese Aktion lässt sich nicht rückgängig machen.',
          ok: 'Löschen',
          danger: true,
        }))
      )
        return
      if (op !== 'rename') return each(op, items, parent)
      for (const i of items) {
        const name = await askName(desk, 'Umbenennen', i.name, 'Umbenennen')
        if (!name) return
        if (name !== i.name) await desk.act({ type: 'file', op, id: i.id, name })
      }
    },
    async place(ids, parent) {
      const wanted = new Set(ids),
        list = desk.state.items.filter((i) => wanted.has(i.id)),
        free = list.filter((i) => !systemFolders.includes(i.id)),
        run = async (op: string, items: Item[], to?: string) => {
          if (items.length) await desk.files(op, items, to)
        }
      if (parent === 'favorites')
        return run(
          'favorite',
          list.filter((i) => !i.favorite),
        )
      if (parent === 'trash')
        return run(
          'delete',
          free.filter((i) => !i.trash),
        )
      await run(
        'restore',
        free.filter((i) => i.trash),
      )
      await run(
        'move',
        free.filter((i) => i.parent !== parent && i.id !== parent),
        parent,
      )
    },
    async newItem(parent, folder) {
      const name = await askName(
        desk,
        folder ? 'Neuer Ordner' : 'Neues Textdokument',
        folder ? 'Neuer Ordner' : 'Dokument.txt',
        'Erstellen',
      )
      if (name) return (await desk.act({ type: 'create', name, folder, parent })).id
    },
    async upload(parent, { files, folders = [] } = {}, take = () => false) {
      const list = files || (await chooseFile('', true)),
        control = new AbortController(),
        over = begin(control)
      let done = 0
      const show = (work: string, stop?: () => void) => {
        const taken = take(work, stop)
        if (!taken || desk.stop) put({ work: taken ? '' : work, stop: taken ? undefined : stop })
      }
      const stop = () => {
        control.abort()
        show('Wird abgebrochen …')
      }
      put({ busy: desk.busy + 1 })
      // A phone that goes dark stops sending
      const awake = list.length > 5 ? await navigator.wakeLock?.request('screen').catch(() => null) : null
      try {
        const failed = list.length
          ? await writeAll(
              desk,
              parent,
              list.map((f) => ({ name: f.name, data: f })),
              (n, all, waits) => {
                if (n < all) done = n
                if (n === all) show('')
                else if (!control.signal.aborted)
                  show(
                    'Hochladen · ' +
                      (n + 1).toLocaleString('de') +
                      ' von ' +
                      all.toLocaleString('de') +
                      (waits ? ' · wartet kurz' : ''),
                    all > 1 ? stop : undefined,
                  )
              },
              control.signal,
            )
          : []
        if (control.signal.aborted)
          desk.notify(
            'Abgebrochen. ' +
              done.toLocaleString('de') +
              ' von ' +
              list.length.toLocaleString('de') +
              ' Dateien sind da.',
          )
        await report(desk, 'Nicht hochgeladen:', [
          ...folders.map((n) => n + ' · Ordner lassen sich nur einzeln anlegen'),
          ...failed,
        ])
      } finally {
        void awake?.release().catch(() => {})
        over()
        put({ busy: desk.busy - 1 })
      }
    },
    keep(pid, read) {
      const p = desk.processes.find((p) => p.pid === pid)
      if (!p) return
      const key = p.draft || crypto.randomUUID()
      desk.patch(pid, { draft: key, dirty: true })
      drafts.keep(key, () => {
        const { app, file } = desk.processes.find((p) => p.pid === pid) || {},
          content = read()
        return app && content ? { app, file, ...content } : undefined
      })
    },
    async draft(pid) {
      const key = desk.processes.find((p) => p.pid === pid)?.draft
      return key ? drafts.read(key) : undefined
    },
    end: (forget) => drafts.end(forget),
    fileMenu(items, parent) {
      const i = items[0]
      if (i.trash)
        return [
          ['Wiederherstellen', () => desk.files('restore', items), <RotateCcw />],
          ['Endgültig löschen', () => desk.files('purge', items), <Trash2 />],
        ]
      const choices = [
        'editor',
        'viewer',
        'player',
        ...installed(desk.state)
          .filter((r) => r.manifest.permissions.includes('files.open'))
          .map((r) => r.manifest.id),
      ]
      return [
        ['Öffnen', () => desk.open(i), <FolderOpen />],
        !i.folder
          ? [
              'Öffnen mit …',
              async () => {
                const app = await desk.ask({
                  title: 'Öffnen mit',
                  choices: choices.map((k) => [k, label(desk.state, k)]),
                })
                if (app) desk.open(i, app)
              },
            ]
          : null,
        [
          'Ausschneiden',
          () =>
            desk.copy(
              items.map((i) => i.id),
              true,
            ),
          <Scissors />,
        ],
        [
          'Kopieren',
          () =>
            desk.copy(
              items.map((i) => i.id),
              false,
            ),
          <Copy />,
        ],
        ['Umbenennen', () => desk.files('rename', [i]), <Pencil />],
        [
          i.favorite ? 'Favorit entfernen' : 'Zu Favoriten hinzufügen',
          () => desk.files('favorite', [i]),
          <Star />,
        ],
        !i.folder ? ['Herunterladen', () => download(fileUrl(i), i.name), <Download />] : null,
        items.every((i) => !i.folder)
          ? [
              'Als ZIP komprimieren',
              async () => (await import('../system/archive.tsx')).compress(desk, items, i.parent),
            ]
          : null,
        isImage(i.name) ? ['Als Hintergrund festlegen', () => desk.set({ wallpaper: i.id })] : null,
        i.history.length
          ? [
              'Frühere Versionen',
              async () => {
                const v = await desk.ask({
                  title: 'Version wiederherstellen',
                  choices: i.history.map((v) => [
                    String(v.rev),
                    new Date(v.time).toLocaleString() + ' · v' + v.rev,
                  ]),
                })
                if (v) await desk.act({ type: 'file', op: 'version', id: i.id, version: Number(v) })
              },
            ]
          : null,
        ['Löschen', () => desk.files('delete', items), <Trash2 />],
      ]
    },
  }
  show()
  return desk
}
