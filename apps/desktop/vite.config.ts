import { readFileSync } from 'node:fs'
import { defineConfig, type Plugin } from 'vite'
import { licenses } from '../../tools/licenses.ts'
const modules = new Set<string>(),
  // The workers are builds of their own
  collect: Plugin = {
    name: 'collect',
    generateBundle(_options, bundle) {
      for (const file of Object.values(bundle))
        if (file.type === 'chunk') for (const id of file.moduleIds) modules.add(id)
    },
  }
export default defineConfig({
  build: {
    chunkSizeWarningLimit: 250,
    // The versions check.js asks for
    target: ['safari16', 'chrome110', 'edge110', 'firefox121'],
    // Safari before 16.4 drops media queries written as ranges, which is what newer targets make of max-width.
    cssTarget: ['safari16', 'chrome107', 'firefox104'],
    rolldownOptions: {
      output: {
        // React changes rarely, so that part stays cached across updates.
        codeSplitting: {
          groups: [{ name: 'react', test: /node_modules[\\/](react|react-dom|scheduler)[\\/]/ }],
        },
      },
      onLog(level, log, next) {
        if (log.code !== 'MODULE_LEVEL_DIRECTIVE') next(level, log)
      },
    },
  },
  worker: { plugins: () => [collect] },
  plugins: [
    collect,
    {
      name: 'licenses',
      generateBundle: {
        order: 'post',
        handler() {
          const source = licenses(modules)
          this.emitFile({ type: 'asset', fileName: 'licenses.txt', source })
        },
      },
    },
    {
      // Not part of the modules: a browser that cannot read those still has to run it
      name: 'check',
      buildStart() {
        const source = readFileSync(new URL('check.js', import.meta.url))
        this.emitFile({ type: 'asset', name: 'check.js', source })
      },
      transformIndexHtml: {
        order: 'post',
        handler: (_html, { bundle }) => [
          {
            tag: 'script',
            attrs: { defer: true, src: '/' + Object.keys(bundle || {}).find((n) => /check-.*\.js$/.test(n)) },
            injectTo: 'head-prepend',
          },
        ],
      },
    },
  ],
})
