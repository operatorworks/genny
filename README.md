# Genny

A web-first private image studio for one owner. Combine a main prompt with reusable attributes and reference photos. Generate a grid, then reroll, vary a result or refine it. References guide the model and do not guarantee fidelity.

## Start with Turbo and edit in Qwen

During a Turbo evaluation window, choose **Turbo Heretic · Evaluation only**, enter a text prompt without photos and select **Generate 4**. Pick a result and choose **Edit** for a specific change or **Result options → Vary 4** for four alternatives.

Set **Model** to **Qwen Image 2.1** before generating with references. If Turbo is qualified only for generation, the edit will show as unavailable until you switch. For a refinement, enter the change instruction. The selected image becomes the first reference and the original grid stays in Library. **Reroll 4** keeps the original model.

## Use the library in Studio

Under **Prompt**, choose **HD anime**, either Magic: The Gathering look (Painterly or Illustrative), or **Photorealistic**. Open **All styles** or **Change** for all twelve presets, **My styles**, **Custom** and **From image**. Choose **Customize** to start with an existing description. **Save as new** stores a reusable copy. **Apply style** copies the displayed name and technique into the current draft. Only the technique goes to the model.

**Clear style** leaves the subject and references in place. **Clear prompt** and replacing a general prompt keep the style. **New** starts over. **Vary** inherits the style. **Edit** starts with Art style set to **None** because the photo already has its look. Describe what to change, such as “Make the pin gold”. Choose the original style to apply it again or pick another to restyle the photo. Mapped poses use realistic photography and cannot take a style.

### Upload once and reuse a photo

Open **Library → Uploaded images**, choose a photo, and enter a label such as “Rooftop rehearsal”. Add “night” and “wide shot” with Enter or a comma, then choose **Save image**. Search for “rehear night” or select both tags. Each selected tag must match exactly. **Edit image** changes the original label and tags.

Choose **Create pose** to select the photo in the pose editor, **Create prompt** to open Describe, or **Create character** to fill a new profile. You decide when to extract, review and save. Each action reuses its own reference, which keeps its own name when you rename or archive the original. If you archive a reference, Genny asks before restoring it.

### Extract a style

Select **Extract from image**, upload a JPEG, PNG or WebP or choose a prompt reference, then select **Extract style**. The photo stays in the library and takes no generation slot. Remove subject details or mistakes. **Save review** records corrections before you apply them. **Apply style** leaves the review in **Activity** until you choose **Save to My styles**. Only acknowledged review changes survive a browser restart. Edit or archive saved styles in **My styles**. Select an edited style again to replace the draft copy.

After a connection loss, check **Activity** or retry the description or linked save with the displayed retry button. For an unconfirmed upload or **Save as new**, refresh the library and inspect thumbnails or matching descriptions. Creating again can leave duplicates. If a source was archived, choose **Copy to Custom** and **Save as new** to save without the link.

### Choose what a reference contributes

Choose a photo or saved prompt under **References**, or use **Browse library** to search, upload and add items. A general prompt replaces the main text. Other scoped descriptions stay separate and use no image slots. In **Describe**, upload or choose a prompt reference, choose a role and select **Describe**. Correct the result and choose **Use in Create**. General text goes straight into the main prompt. Scoped text is saved first. **Save draft** keeps an unfinished review in **Activity**.

**More → Preview prompts** shows all image instructions and directions. **Generate 4** or **Generate edit (1)** starts the batch. **Result options** shows the saved prompt and style. Expand **Inspect inputs** for exact prompts. Choose **Edit as draft** or **Use without main prompt** to reuse the style. Reroll uses the frozen batch text. For old drafts with an Artistic style reference, choose a style again when editing.

In **Library → Manage references**, choose **prompt** and **Edit prompt** to change its name and text. Existing batches keep their original text. Select an edited general prompt again to replace the draft copy.

**Library** searches generated results and saved descriptions. Browsing leaves your Create draft intact. **Back** in Edit restores the previous draft. Press Ctrl or Cmd and Enter to generate. If the response is lost, **Retry acknowledgement** checks the original request without creating a second batch. Check for the result in Library before discarding a pending request.

A character profile copies a character and optional body, hair and outfit selections into your draft. Resolve conflicts before applying it. Restore archived members or create a replacement profile. For an outfit or object, choose either text or one photo cropped to the item. People in an uncropped reference can change the character. The nine library slots are shared across all photo roles. A parent uses a separate slot.

### Direct one to three adults

1. Upload distinct **Character** portraits. Use straight-on, head-to-thigh photos against plain backgrounds. The renderer samples facial features and clothing at fixed locations, so tight headshots, unusual framing or busy backgrounds can produce poor results.
2. In **Create → Pose**, extract people from a **Pose** photo or start blank. The photo stays private and supplies geometry only. When detection misses someone, add a mannequin and place it over a known landmark. Dashed points are estimates.
   - Frame a square in the photo. **Shot** shows the saved composition. In **Inspect**, orbit, pan or zoom to reach joints outside the shot. **Use custom shot** saves the inspection view and hides the photo. **Match photo** restores the last photo crop.
   - Select a joint in **Move** and use **Focus** to find it. Drag a bone to move the whole person. Drag a wrist or ankle to bend its limb, then adjust depth or flip the bend. **Layer nearer** and **Layer farther** adjust depth and scale together to preserve framing. Check overlaps in the preview.
3. Select a letter and choose a portrait. Swap moves its face, hair, body and outfit directions together. Leave each field empty to preserve that trait. Assignments stay attached when figures cross. Use the main prompt for action and setting.
4. Choose **Use pose**, then **Review pose**. Inspect the actual prepared composite and prompt and approve both before generating one Turbo Heretic edit. Changes require another review. **Repeat** uses the frozen inputs and seed. **Edit as draft** allows changes. **Compare** links pan and zoom across an adjustable split.
5. For joined hands, open **Result options → Refine joined hands**. Review each grip and apply it separately. Each uses one extra edit. Use the mirrored option for standing groups. Download the combined PNG from the original result. The original remains intact.

Hand anatomy, physical contact and identity can drift. Hands resting on shoulders remain a known limitation. Check results individually. See [private trial results](docs/heretic-binding.md).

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
