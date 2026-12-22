# BrowserOS

[Deutsch](README.de.md)

A desktop that runs in a browser tab: windows, taskbar and start menu, files that follow your account to every device, an app store with sandboxed apps, and Browser Lite, a real WebKit browser compiled to WebAssembly. You host it yourself.

![BrowserOS with the file explorer and Browser Lite](docs/desktop.webp)

> **Status:** working preview for development and controlled tests. Read the [known limits](docs/betrieb.md#grenzen-dieser-version) before you open an instance to the public. The interface and the detailed guides are in German.

## Features

- **Desktop.** Move, snap, group and restore windows, search, workspaces, light and dark theme. Works with mouse, keyboard and touch, from phones to large screens.
- **Built-in apps.** Explorer, text editor, photos, media player, calculator, terminal, task manager, screen recording and ZIP archives.
- **Files and sync.** Changes show up on your other devices right away. Older versions are kept, conflicting edits become a copy, and files saved during a short outage are sent later.
- **App store.** Apps are ZIP packages with a [manifest](docs/spec/app-manifest.v1.schema.json). They run in an isolated frame and only get what the user allows. A reviewer approves every version.
- **Browser Lite.** Opens websites in a WebKit engine of its own, based on [browser-lite](https://github.com/BrowserProject/browser-lite). It is slower than your browser, see the [measurements](docs/betrieb.md#grenzen-dieser-version).
- **Private services.** An optional gateway reaches selected services in a Tailscale network.

## Try it

You need Node.js 24.10 or newer.

```bash
git clone https://github.com/BrowserProject/browseros.git
cd browseros
npm ci
npm run dev
```

Open <http://localhost:5173>. You start as a guest; to keep your data, create an account in the start menu. Everything is stored in `.data/`. This mode is meant for your own computer only.

Browser Lite needs its engine, a download of about 140 MB. Restart the server afterwards and install Browser Lite from the app store.

```bash
npm run browser-lite
```

## Host it

Docker Compose starts the desktop with PostgreSQL, S3 storage, Keycloak for sign-in and Caddy for HTTPS. Point `os`, `apps`, `login`, `browser` and `browser-private` of your domain to the server, then:

```bash
node tools/setup.mjs self example.org
docker compose up -d --build --wait
```

`self` lets only administrators create accounts, `hosted` lets everybody register. The [operations guide](docs/betrieb.md) covers the first sign-in, settings, backup, restore and updates.

## Documentation

| | |
| --- | --- |
| [Operations](docs/betrieb.md) (German) | Installation, settings, Browser Lite, Tailscale, backup, limits |
| [Building apps](docs/apps.md) (German) | Package format, SDK, permissions, review. The [notes app](examples/notes) is a complete example |
| [Development](docs/entwicklung.md) (German) | Project structure, tests, how sync works, load test |
| [Contributing](CONTRIBUTING.md) | Before you open a pull request |
| [Security](SECURITY.md) | How to report a vulnerability |

The build lists the licenses of all bundled packages and fonts under Settings → System → Licenses.
