# Genny

A web-first private image studio for one owner. Combine a main prompt with reusable attributes and reference photos. Generate a grid, then reroll, vary a result or refine it. References guide the model and do not guarantee fidelity.

## Start with Turbo and edit in Qwen

During a Turbo evaluation window, choose **Turbo Heretic · Evaluation only**, enter a text prompt without photos and select **Generate 4**. Pick a result and choose **Edit** for a specific change or **Result options → Vary 4** for four alternatives.

Set **Model** to **Qwen Image 2.1** before generating with references. If Turbo is qualified only for generation, the edit will show as unavailable until you switch. For a refinement, enter the change instruction. The selected image becomes the first reference and the original grid stays in Library. **Reroll 4** keeps the original model.

## Use the library in Studio

Choose a photo or saved prompt under **References**, or use **Browse library** to search, upload, and add items without leaving your draft. Select **Close** to close the drawer. **Generate 4** or **Generate edit (1)** starts the batch directly. Expand **Inspect inputs** on a batch to see the exact prompts.

### Choose what a reference contributes

**Result options** shows the main prompt saved with the selected batch. Choose **Edit as draft** to revise it or **Use without main prompt** to keep its references and start with empty main text. **Clear prompt** affects the current draft. **More → Preview prompts** shows the full text for each image, including automatic reference instructions and variation directions. Reroll always uses the frozen batch text.

In **Library → Manage references**, choose **prompt** and **Edit prompt** to change its name and text. Existing batches keep their original text. A general prompt already copied into a draft is independent of its library entry. Select the edited version again to replace the draft copy.

A **General** prompt replaces the entire main text. You can edit it immediately. **Artistic style** and other scoped descriptions stay separate. For example, select a watercolor style, change “A lighthouse” to “A sailboat” and keep the same style. Replacing watercolor with ink leaves the sailboat in place. A saved description uses no image slot. Remove descriptions of competing people from the main text when combining identity and pose.

In **Describe**, upload or choose a prompt reference and select **Describe**. Correct the text, then choose **Use in Create**. General text goes straight into the main prompt. Scoped text is saved first. The photo stays out of generation. **Save draft** keeps an unfinished review on the server. Find it again in **Activity**. Only acknowledged changes survive a browser restart.

**Library** searches generated results and saved descriptions. Browsing leaves your Create draft intact. **Back** in Edit restores the previous draft. Press Ctrl or Cmd and Enter to generate. If the response is lost, **Retry acknowledgement** checks the original request without creating a second batch. Check for the result in Library before discarding a pending request.

A character profile copies a character and optional body, hair and outfit selections into your draft. Resolve conflicts before applying it. Restore archived members or create a replacement profile. For an outfit or object, choose either text or one photo cropped to the item. People in an uncropped reference can change the character. The nine library slots are shared across all photo roles. A parent uses a separate slot.

### Compose two or three adults

In **Create → People**, choose **+ Add people**. Use **Prompt** for the setting and shared action, such as “Two musicians rehearsing on a wooden stage.” Describe each person separately, including what they wear and do. For example, put “A woman in a red blouse playing a violin” on the left and “A bald man in a white shirt playing a saxophone” on the right. Use **+ Add middle person** for a trio.

For a couple, choose **Hugging**, **Kissing on the lips** or **Holding hands** under **Interaction**. Use each row for appearance and clothing and put the setting in **Prompt**. The interaction supplies the shared pose. Choose **Separate actions** to return to individual poses or add a third person.

You can generate from text alone or add one **Character** photo. Choose who gets that face and optionally list distinctive features. Moving a row moves its photo assignment. Saved hair, body, expression, outfit and object text apply to the person with the photo, or the left person without one. Style, composition, lighting and palette affect the scene. Describe other references in words while using people.

Choose **More → Preview prompts** to inspect the exact instructions. **Remove people** drops the rows and their formatting, keeping your main prompt and library selections. Remove the character chip separately to stop using that photo. Freeform drafts keep their usual behavior.

### Track and stop work

**Activity** lists queued and running tiles and descriptions, reviews and recent results. One worker runs at a time. Cancel an individual job or choose **Cancel remaining** on a grid to keep finished images. Stopping a running worker can briefly disconnect the studio. Wait for reconnection and check Activity before retrying. Retry creates new work. Reroll keeps the original prompts and prepared images, including older stacked prompts. Vary and refine copy those older texts into one editable field. Shorten overlong text or replace it before generating.

The private deployment is authorized for qualification. Visual fidelity remains unscored. See [release evidence](docs/profiles.md#reference-role-release-evidence) before installation.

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
