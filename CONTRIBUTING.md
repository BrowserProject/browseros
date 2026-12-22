# Contributing

Bug reports and pull requests are welcome. For larger changes, please open an issue first.

1. Set up the project as described in the [README](README.md#try-it). The [development guide](docs/entwicklung.md) (German) explains the structure.
2. Keep the change small and add a test that fails without it. Texts in the interface are German, code comments and commit messages English.
3. Run `npm run format`, `npm run check`, `npm test` and `npm run e2e`. CI also checks Firefox, WebKit and a complete installation.

Never commit `.env`, `infra/generated/`, `.data/` or backup files. They contain credentials or user data.

Problems with how Browser Lite displays or runs a website usually belong to [browser-lite](https://github.com/BrowserProject/browser-lite/issues).

Please report security problems privately, see [SECURITY.md](SECURITY.md).
