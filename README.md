# Genny

A web-first private image studio for one owner. Combine saved prompts and character, pose and scene photos. Review the exact prompts, generate a grid, then reroll, vary a result or refine it. References guide the model and do not guarantee fidelity.

## Development

Use Node 24.22.3 and npm 11.19.1. From this directory run

```sh
nvm use
npm ci
npm run check
npm test
npm run build
npx playwright install chromium
npm run test:e2e
```

Tests run a disposable Python 3 worker at /usr/bin/python3. Playwright serves the built React app locally with a test-only proxy identity. No GPU or sibling checkout is needed. The TypeScript contracts live in packages/contracts. The Fastify API serves the built studio and owns one SQLite queue. Switchboard is vendored under vendor/switchboard with its MIT license inside the npm package.

For private deployment, qualification and recovery see [Operations](docs/operations.md) and [Spark profiles](docs/profiles.md). Production requires a protected Unix socket and authenticated HTTPS proxy.
