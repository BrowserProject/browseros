// Runs inside the Browser Lite sources (tools/browser-lite.sh): node vendor.mjs <output folder>
import { build } from 'vite'
await build({
  configFile: false,
  base: './',
  logLevel: 'warn',
  plugins: [
    {
      name: 'entry',
      resolveId: (id) => (id === 'browser-lite' ? '\0browser-lite' : undefined),
      load: (id) =>
        id === '\0browser-lite'
          ? [
              ...['core', 'ui', 'transport-wisp'].map((p) => `export * from '@browser-lite/${p}'`),
              // What the reference browser knows about typed text and the back button of the device
              ...['typed-kind', 'host-history'].map(
                (f) => `export * from '${process.cwd()}/apps/demo/src/${f}.ts'`,
              ),
            ].join('\n')
          : undefined,
    },
  ],
  build: {
    target: 'es2023',
    outDir: process.argv[2],
    emptyOutDir: true,
    // The audio worklet has to stay a file of the same origin
    assetsInlineLimit: 0,
    modulePreload: false,
    rollupOptions: {
      input: 'browser-lite',
      preserveEntrySignatures: 'strict',
      output: { entryFileNames: 'index.js', chunkFileNames: '[name].js', assetFileNames: '[name][extname]' },
    },
  },
})
