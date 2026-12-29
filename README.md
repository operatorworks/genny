# Genny

A web-first private image studio for one owner. Combine saved prompts and character, pose and scene photos. Generate a grid, then reroll, vary a result or refine it. References guide the model and do not guarantee fidelity.

## Start with Turbo and edit in Qwen

During a Turbo evaluation window, choose **Turbo · Evaluation only**, enter a text prompt without photos and select **Generate 4**. Pick a result and choose **Refine 1** for a specific change or **Vary 4** for four alternatives.

Set **Model** to **Qwen Image 2.1** before generating with references. If Turbo is qualified only for generation, the edit will show as unavailable until you switch. For a refinement, enter the change instruction. The selected image becomes the first reference and the original grid stays in History. **Reroll 4** keeps the original model.

## Use the library in Studio

Choose a photo or saved prompt under **References**, or use **Browse library** to search, upload, and add items without leaving your draft. Select **Done** to close the drawer. **Generate 4** or **Generate 1** starts the batch directly. Expand **Inspect inputs** on a batch to see the exact prompts.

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
