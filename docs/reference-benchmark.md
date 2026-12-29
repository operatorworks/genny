# Reference qualification

Run the CPU checks from the repository root with the workspace contracts built.

```sh
source ~/.nvm/nvm.sh && nvm use
node_modules/.bin/vitest run tests/unit/benchmark.test.ts
```

The operator harness is outside CI. Use an isolated disposable candidate, an exclusive owner window, and synthetic or consenting unrelated subjects with licensed donors. Keep all artifacts on a private local volume. The harness prints only generic stop messages. The journal contains sensitive material including request bodies, prompts, output images and the treatment mapping.

## Window

Use the authentication setup in [operations](operations.md). Set GENNY_ORIGIN to a canonical HTTPS origin, GENNY_DISPOSABLE_ORIGIN independently to the same confirmed disposable origin, GENNY_DATA to the absolute disposable data root, and GENNY_COOKIE privately to the short-lived owner cookie. The authenticated NetBird alternative uses GENNY_NETBIRD=1 and GENNY_HOST naming the observed host. Set GENNY_ROLE_FIXTURES to a canonical absolute JSON file outside all checkouts and the data root. Use a dedicated directory with mode 0700 and file mode 0600. Use one runner per fixture.

Before opening the window, verify the pinned worker, installed base counts, local extraction, exclusive GPU lease and configured 35 GiB reserve. An independent operator monitor must atomically refresh a sibling file named by appending `.window` to the fixture path. The runner checks this local evidence before each request and rejects a stale sample after 15 seconds. The monitor supplies the attestations and Linux MemAvailable from the candidate, including on the NetBird path. Example shape with placeholders for the timestamp and reading:

```json
{
  "origin": "https://fixture.invalid",
  "data": "/disposable",
  "exclusive": true,
  "gpuLease": true,
  "localExtraction": true,
  "workerPinned": true,
  "baseCounts": true,
  "reserveGiB": 35,
  "memoryGuard": false,
  "sampledAt": 0,
  "memAvailableKiB": 0
}
```

Use Unix milliseconds. Stop refreshing on lost isolation. Latch any guard activation in memoryGuard. Keep high-frequency host samples through cold and warm extractions, including a large allowed image. The runner samples at submission and roughly once per second during polling. Each private .describe record includes the minimum observed memory, elapsed milliseconds, correction flag and suggested allowance in GiB. Use the largest peak drop from both sources, round up to GiB, add four and take at least 36. Apply that vision allowance above the reserve and repeat verification before release. A stopped client can leave accepted work active. Inspect containment and the current queue before resuming.

## Fixtures

Use a JSON array. The following abbreviated example shows one character pair. Substitute actual disposable IDs, revisions, expected prompt fragments and directions. Include a second independent subject for the same role and representation. Keep keys opaque and unique.

```json
[
  {
    "key": "a17",
    "role": "character",
    "representation": "photo",
    "identity": true,
    "target": "Recognizable intended subject",
    "attributes": ["eye spacing", "jaw shape"],
    "forbidden": ["donor jacket", "donor wall"],
    "directions": ["front view", "side view", "wide view", "close view"],
    "control": {
      "command": {
        "kind": "grid",
        "draft": {
          "model": "qwen-image-21",
          "character": [], "pose": [], "scene": [],
          "savedPromptIds": [], "freeText": "A portrait"
        }
      },
      "profileId": "<zero-input profile UUID>",
      "revision": "<64 lowercase hex digits>",
      "inputs": [],
      "bindings": []
    },
    "treatment": {
      "command": {
        "kind": "grid",
        "draft": {
          "model": "qwen-image-21",
          "character": ["<character UUID>"], "pose": [], "scene": [],
          "savedPromptIds": [], "freeText": "A portrait"
        }
      },
      "profileId": "<one-input profile UUID>",
      "revision": "<64 lowercase hex digits>",
      "inputs": ["<character UUID>"],
      "bindings": ["Preserve the character identity from image 1"]
    }
  }
]
```

Use one control grid and one treatment grid of four tiles each per independent case, holding draft, directions and other references constant except for the tested role. Omit draft directives. List every expected image UUID in order, starting with any parent, then character, pose, scene, outfit and object. Include exact role and numbered-image clauses in bindings. Pin each arm to its expected profile and revision. The result files record profile changes, settings, prepared byte totals, prompt lengths and first and last observed completion times including interruptions.

Start with the same distinct character and pose donor against character alone in both guide and photo modes. Repeat both with competing general prose. Use separate representation names for each condition. Specify poseMode explicitly for mixed pose and supply guideHash for the prepared guide PNG. Check posture separately from identity. Include character against text, scene against no scene and general against manual intent. Next cover outfit, body, expression, composition and style, then lighting, hair, object and palette. For each new role include a conflicting donor paired with a character and mark conflictingDonor true. For outfit and object use both scoped text and isolated images on matched subjects and mark exactDetail true on the detail case in each group.

For extraction set review to an object with assetId of the prompt-reference and text containing the owner's intended reviewed wording. Use the same starting savedPromptIds in both arms. The runner requests the tested role, pauses with a private .review file and requires human comparison of generated and proposed text. Inspect for invented or unrelated details. To approve, rename that file to .approved and resume. If wording must change, reject the case and prepare a fresh fixture with the corrected wording. A scoped save adds the returned prompt ID to treatment. General replaces freeText. The source stays out of the image list. The .describe record retains the generated wording and whether it needed correction.

Use comparison values `intent`, `profile`, `combined` or `turbo-parent` for supplemental owner comparisons with independent arm commands. Include a manual draft and its equivalent profile expansion, then character with pose, outfit and expression. For optional Turbo use a text-only grid and the resulting output ID in a separate base vary or refine comparison fixture. Record original parent hash and preserved details. Compare the compiled profile draft against the manual selections before submitting. Qualification of a representation requires its two scored pairs. Supplemental cases receive independent owner verdicts.

## Execution and recovery

During the authorized window, with the private environment and current built contracts:

```sh
OP_SPARK_E2E=1 node tests/reference-benchmark.mjs
```

Run the same command to resume. Keep the fixture immutable and preserve its entire sibling .run directory. Each mutation checkpoints the serialized body and idempotency key using a flushed private file and atomic rename before POST. A missing acknowledgement replays that exact request. An acknowledged ID resumes polling. Keep the journal through failures and investigate failed, partial or duplicate outputs before further submissions. Inspect private records locally. Never paste photos, prompts, authentication or journal contents into logs.

## Owner grading

Give the owner only blind.json, the corresponding random-token PNGs in the listed order, and neutral reference material for the intended identity and attributes. Hide filenames of checkpoints, timestamps and arm mappings. Inspect whole images. Set first and second independently for the two listed attributes. Set identity true for recognizable intended identity, false for a missed match and null when identity is outside the case. For every case with identity true, including character versus text, judge both arms against the same intended character without revealing the treatment. Mark substitution for a donor face, clothing, scene, markings and other for unwanted secondary cues, including either listed forbidden cue. Fill every applicable field with true or false. On each case set ownerReviewed true, ambiguous false and verdict to pass or fail. Replace ambiguous or ceiling-limited cases and repeat both arms in a fresh fixture.

Score locally with GENNY_ROLE_FIXTURES set:

```sh
node tests/reference-benchmark.mjs score
```

Inspect scores.json, comparison files and owner verdicts. Both attributes must match on at least six of eight treatment tiles, at least two above control. Require seven of eight intended identities when applicable, at most one identity lost against control, zero donor substitutions and at most one tile with secondary leakage. Any owner failure or threshold failure exits nonzero. Compare corrections, latency, bytes, identity and exact-detail gains across text and isolated photo. Prefer comparable text. Require a documented exact-detail benefit and passing identity before selecting extra pixels. Keep the original mixed-identity failure blocking the affected path. This small screen requires operator review of coverage, revisions, memory evidence and the final representation decision.
