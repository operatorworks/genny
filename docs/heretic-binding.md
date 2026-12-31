# Private Heretic assignment proof

This is a candidate for a disposable Spark installation only. Schema 5 refuses version 1–4 databases. Keep the deployed data, socket, proxy route and installation untouched. Stop before editor integration or release until the owner grades every arm successfully.

Use the [private benchmark window](reference-benchmark.md) and [accepted Turbo edit configuration](profiles.md). Require the operator's independently accepted edit cold report, matching discovery and revision, separate count-zero regression, masked inactive text service, current worker pin, shared lock, reserve and systemd containment. Record the absolute paths of the private data root, socket, profile configuration and executable and the disposable HTTPS origin privately. Verify the routes and isolation before starting. Upload individual licensed portraits of synthetic or consenting adults and any pose originals to the disposable library. Use the normalized hash and oriented dimensions for each photo origin. Never commit fixtures, prompts, images, monitor records or journals.

Use the same environment and monitor as the reference benchmark. Add boolean attestations `textMasked`, `generateVerified` and `contained`, the accepted `editReport` SHA-256, profile `revision` and UTC Unix millisecond `endsAt` to each monitor sample. Stop refreshing on any loss of readiness. Keep independent cold and warm timing and peak memory samples through the entire window. The journal records minimum sampled available memory and submission-to-first-output time. A resumed timing includes downtime and needs separate measurement.

Set GENNY_ROLE_FIXTURES to the private JSON file. See tests/unit/binding.test.ts for a synthetic protocol example. Supply these fields.

- Copy profileId, revision, settings, source dimensions, maxBytes and editReport from the accepted configuration and discovery. Set budgetMs to the operator's conservative per-edit window including drain.
- Give changes four short strings keyed by face (expression), hair, body and outfit.
- Supply scenes in order, three pairs then three trios. Each contains a grid command with a reviewed mapped draft and contacts as pairs of zero-based figure and joint indices. Sort figures and bindings by A/B/C, specify depth independently and leave overrides absent. Include at least six major visible joints each, crossing arms, joined hands, seated occlusion, distinct stances and a manual layout. Put the action in freeText. Check the first pair and first trio support all changes.

Run `OP_SPARK_E2E=1 node tests/heretic-binding.mjs`. The runner previews and freezes all 22 arms before the first submission. Preserve the entire sibling .binding directory and use the same command to resume. Verify queue isolation before resuming. For final qualification set proofFreeze in a separate fixture to the absolute private path of the original freeze. Keep the same asset IDs, scene IDs, settings and revision. Any difference aborts before submission. Never replace it to accept drift.

Give the owner only the blind directory, a neutral roster of portraits with asset IDs and the list of possible changes. Keep the key private. Review in random order. Each JSON sheet gives full-output target coordinates. Record actual count, correct contact, correct limb ownership (limbs), absence of board artifacts (clean) and absence of donor surroundings (background). Record contactQuality as natural, unnatural or missing_or_misplaced. Only natural contact passes. Record anatomy as true only when hips, legs and other joints connect plausibly on all figures. Grade build against the portrait independently of landmark accuracy. For each target record characterAssetId and each observed trait as preserved, the exact observed change string, or wrong. Use unknown for an unidentifiable person. Annotate the 33 output points in pixels with null for missing joints. Do not align or fit the output.

Run `node tests/heretic-binding.mjs score` with GENNY_ROLE_FIXTURES still set. Inspect private scores per arm. Every identity, trait and contact must match, with at least 90% of visible joints per person and every contact endpoint within 5% of the full output diagonal. Any failure stops advancement. Preserve the evidence for the owner.

## Experimental full-frame input

The initial board reproduced labels and the portrait strip and transferred identity between figures. The subsequent experiment replaces the strip with a full-size composition. It uses a front-facing, centered studio portrait of each adult, cropped from head to mid-thigh, with hands at the sides against a plain background. Shoulder height is about 36% of the frame and waist height about 80%. Use square character photos and a square qualified edit profile. Review the preview carefully. Arbitrary library framing, rotated bodies, missing hands and busy backgrounds have not been qualified.

Composition v9 rasterizes the same 3D surfaces shown in the editor. Facial and shirt texture comes from frontal portrait patches. Other surfaces use sampled colors. A guide for a seat sits behind the figures. A foreground guide covers them. Both use normalized coordinates in the final square. Cells bound the pixels each person owns. Visibility excludes covered points from scoring but preserves in-frame contact coordinates. The model receives one RGB image, without the pose source or editor controls. This guidance cannot guarantee accurate anatomy or identity.

### Crop trial

Use a separate private directory and the same disposable profile and isolation controls as the assignment proof. Before generating, freeze the approved commands, prepared bytes, prompt intent, ordered portrait hashes and seed. Keep the schema 4 baseline separate. Compare representable scenes with their v8 boards and original outputs. Document why a missing baseline cannot represent the shot. Record attempted and corrected detector fits separately.

Use a private JSON array in order `face`, `waist`, `side`, `reach`, `cross`, `seated`, `trio`. Each record contains name, command, board, intent, seed, portraits (ordered SHA-256 hashes), output (SHA-256), attemptedFit, correctedFit and either baseline (board, intent, seed, portraits, output) or unsupportedReason. Place NAME.prepared.png, NAME.output.png and NAME.observed beside it. Keep these files owner-only outside the repository. Grade independently before inspecting projected targets. Include output hash, count, booleans crop, edgeExits, overlap, clean and noSwaps, and people in figure order. Each person has identityVisible, identity (portrait hash or null if unseen), and 33 points (output-pixel pairs or null). A person with no scorable landmarks requires explicit ownerSilhouetteAndEdges approval.

Run `node tests/pose-crops.mjs /absolute/private/study.json`. Review the sibling .scores report, including pixel deltas against v8. Require every scene to pass, with at least 90% of each person's visible landmarks within 5% of the diagonal. Hold rollout on any failure. Keep full-body results separate.

## Offline detector feasibility

The CPU probe uses Python 3.12 on Linux aarch64, mediapipe 0.10.18 and the [Full float16 v1 Tasks bundle](https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_full/float16/1/pose_landmarker_full.task). Check SHA-256 against tests/pose-feasibility.py before use. The legacy bundled TFLite files alone lack the preprocessing metadata for this interface. Run offline with a private absolute output path outside any checkout.

```sh
OMP_NUM_THREADS=1 OPENBLAS_NUM_THREADS=1 "$GENNY_POSE_PYTHON" -IB tests/pose-feasibility.py \
  "$MODEL" "$REPORT" "$PNG1" "$PNG2" "$PNG3" "$PNG4" "$PNG5"
```

Each oriented PNG needs a sibling .observed file replacing the extension. Supply a JSON array of people. Each person is an object mapping decimal landmark indices to independently marked pixel pairs. Include all visible major joints and contact points. Set a sibling .corrected only for manual corrections, using the full array of 33 pixel pairs or nulls per figure. Review raw and corrected results separately. The report is written exclusively, so use a new report path on each run. Count mismatches fail the raw image. The screen requires four raw images including a pair and trio meeting 90% per figure within 5% of the source diagonal and all annotated points correct after edits. This checks detector feasibility independently of generation. It does not test the future editor or qualify arbitrary photos.

## Anatomy experiments

The owner rejected the earlier full-frame study for implausible grips, build drift and disconnected thighs. Versions 7 and 8 extend the portrait crop through the shirt hem and connect the upper thighs below the hip landmarks. Version 7 drew fingers directly. Heretic reproduced their outlines. Version 8 uses shaded overlapping palms, a wider range of torso widths and a separate width estimate for the legs.

On Spark, both variants failed visual inspection on the same three diagnostic scenes (standing pair, standing trio and seated pair). The revised standing figures had more continuous hips. Merged fingers persisted. The portrait-based build estimate still depends on the sleeves and framing. These trials do not qualify the renderer. Preserve the original inputs and the private diagnostic journals separately from any future blind run.

The owner preferred the revised standing pair and body shapes, with the trio and seated grips still failing. A follow-up replaced one shaded palm with a rotated hand from the portrait and repeated both scenes with a cupped-grip instruction. All four diagnostic shots still showed merged fingers. Retain version 8 for comparison. The hand experiment remains outside the selected renderer.

## Localized hand trial

The owner authorized a diagnostic exception to the single-edit plan. Keep the first pass as an immutable parent. Use one separate Heretic refinement for each grip, always from the same parent. Two grips cost two additional worker calls. The comparison uses manual centers on the first output. It does not establish automatic detection, generalization or approval to ship.

In the disposable candidate only, crop the completed mapped parent before preparing the sole input for a refinement. Require a 512-square parent. Use integer in-bounds left, top and even size in parent pixels. Resize the square crop to 512 with sharp, remove alpha and use lossless PNG with adaptive filtering and compression level 9. Preserve the accepted edit profile, revision, queue admission, memory monitor and worker. Freeze the region, parent, prepared hash, instruction and preview before submission. Check the prepared hash again through the batch input route. Reject a changed parent or output digest.

Trial A used 112-pixel crops and trial B used 80-pixel crops with different wording. Both used the same centers and a circular mask of radius 28 with a 7-pixel feather. These comparisons vary two factors. Use blendDetails from apps/server/src/inference/blend.ts to blend verified detail bytes back into the original in one operation. Compare all RGB pixels outside the masks to the original. Store the outputs privately and grade fingers, thumb placement, wrist continuity and skin tones independently of contact position. The trial runs offline. Studio offers optional joined-hand edits from the original result.

The owner preferred A and flagged malformed fingers in B. The disposable candidate now accepts only the 112-pixel trial region. Supply region with left, top and size on a refine command, a completed mapped output as parentOutputId and no additional image references. The region is part of the preview digest and the saved snapshot, including when two different crops would have indistinguishable pixels. The new slot holds the enlarged detail alone. For another grip, start from the original parent. The blend remains a separate private diagnostic step.

The follow-up rotated identities in three layouts with matching first-pass prompts and joint targets. Version A gave both hands the same skin tone on the swapped standing pair. On the identical crop, describing each hand by its cuff and position in the grip restored the distinction. This was a manual, scene-specific correction. It does not establish reliable binding. All five blends retained every RGB pixel outside the masks. Preserve the failed arm alongside the retry.

## Ten-shot automatic grip diagnostic

This private screen runs both portrait assignments for five layouts. It includes two crossed-arm controls, four pairs holding hands and four trios with two handholds each. The original 22-arm qualification remains separate. A comparison preference or a successful diagnostic does not qualify a release.

Build with Node 24.22.3 and npm run build. Use the same private fixture, owner session, readiness checks, reserve and continuously refreshed monitoring window as the binding proof. Allow time for ten first passes and up to twelve additional single-input edits. Keep the data and all trial files outside the checkout. The default command creates a sibling .grips directory beside the fixture. Repeat the command to resume, keeping every journal and the same original fixture.

```sh
OP_SPARK_E2E=1 node tests/grip-trial.mjs
```

The planner pairs different figures’ visible wrists within 12 pixels on the 512-square board. This trial treats every such pair as a refinement candidate. It cannot judge whether a grip already looks natural. It locates the hands near the wrist targets using warm pixels. It samples the bound portraits for garment colors and cheek brightness, then estimates the foreground hand using upper midtones in the crop and the original drawing order. Lighting, similar sleeve colors, skin-colored backgrounds, hidden elbows and nonstandard framing can make these cues unreliable. Ambiguous multiway contacts, overlapping masks and crops outside the frame require review. Clothing overrides are outside this screen.

Each crop uses the original output. The planner freezes all regions and instructions before the first refinement. The script verifies the input bytes and each attempt before blending, then creates a new random order under details/blind. Keep all other files private from the grader. Give the owner only these final images, score sheets and the roster. Record handIdentity separately from contactQuality. Check both wrists against their sleeves and verify body continuity even when the hands are correct. Mark visible joints independently on the final images. Export one JSON object keyed by blind token. Grade offline with the original fixture and a private export.

```sh
node tests/grip-trial.mjs score "$GENNY_ROLE_FIXTURES.grips" "$PRIVATE_EXPORT"
```

## Shoulder contact follow-up

The owner accepted six of ten shots. All portrait assignments matched. Four failed for unnatural contact, including both crossed-arm scenes. The owner identified how hands rested on the shoulders as the issue in those scenes.

For a new private fixture only, set shoulderContacts to true to include wrist-to-shoulder contact. The original trial retains its two unedited controls. Allow up to four additional Heretic edits for the two crossed-arm scenes. Each free wrist within 36 pixels of exactly one other person's shoulder gets a detail centered between the wrist and that shoulder. The hand takes its color and cuff from the reaching person, while the garment under the fingers comes from the other person. Ambiguous targets and overlapping masks stop the trial. A targeted retry is separate evidence and cannot replace a failed grade.

The owner accepted the mirrored handholding retries for the standing pair and trio. The sharper shoulder retries looked less natural. Keep shoulder edits off by default. For a fresh trial, set `mirrorGrips` to true to flip the handholding crops horizontally before inference. The planner reverses cuff directions while preserving each person's skin and sleeve references. The server includes the mirror option in the approved region and prepares the flipped input. The trial restores the output orientation before blending. This applies to every joined-hand crop in that trial, so previously successful poses also need evaluation. The original blind result remains six of ten.

## Owner disposition

The owner accepted the original shoulder poses as a known limitation after the raised wrists also looked less natural. Keep those original targets. Preserve the standing pair and trio handholding improvements as optional separate mirrored edits. This is a qualitative acceptance of the ten-shot scope with targeted retries. It does not establish success on all 22 proposed arms or independent trait isolation.

The offline detector returned counts 3, 2, 2, 2 and 3 on the five private sources in the integration check. No annotated joint was missing. One joint in the fourth image needed correction. All five met raw thresholds and passed after correction. The isolated CPU worker took 0.92, 0.71, 0.72, 0.74 and 0.67 seconds including startup on Spark.
