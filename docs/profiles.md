# Spark profiles

Set `GENNY_PROFILES` to an absolute path outside the web and data roots. The operator owns this JSON file and the pinned executable tree. Give the service read access only. Verify the complete Spark checkout at `94532f543eac3dfb26c422f33212a6f48c6bd6d9` and its runtime before pinning the executable. Never use a path writable by an uploader.

This example shows the first two actions. Replace both placeholder hashes with lowercase SHA-256 hex from `sha256sum` on the indicated files. Replace the example memory value with the measured admission threshold.

```json
{
  "executable": "/opt/spark/spark/worker/image-backend",
  "executableHash": "<SHA256 of image-backend>",
  "modelRoot": "/srv/models",
  "runtime": "/srv/spark/runtime",
  "gpuLock": "/run/inference/gpu.lock",
  "pause": "/run/inference/paused",
  "requiredMemoryBytes": 68719476736,
  "profiles": [
    {
      "id": "93541853-0bbc-483b-8d2e-1bfc9a371101",
      "model": "qwen-image-21",
      "count": 0,
      "state": "/srv/spark/state/1",
      "evidence": "/srv/spark/evidence/1",
      "evidenceHash": "<SHA256 of state/1/qualified-images/qwen-image-21.json>",
      "size": 512
    },
    {
      "id": "93541853-0bbc-483b-8d2e-1bfc9a371102",
      "model": "qwen-image-21",
      "count": 1,
      "state": "/srv/spark/state/1",
      "evidence": "/srv/spark/evidence/1",
      "evidenceHash": "<same SHA256 after both qualifications>",
      "size": 512
    }
  ]
}
```

Use one stable UUID per action and exact input count. Count zero means generate. Positive counts include any parent. Add counts 2 through 10, each with its own qualified state and evidence directories. Use actual approved square output sizes. Check all 11 base actions in the studio before enabling the full workflow. Spark applies square padding to the first Qwen reference internally.

Provision one existing writable `gpuLock` for all cooperating consumers. Creating the shared `pause` file or any state's `admissions-suspended` blocks dispatch. Keep state, runtime, evidence and qualification files at their pinned paths. Change installations only while drained. Replace configuration atomically. Discovery refreshes on demand after 60 seconds and before every launch. A changed revision requires a fresh recipe preview. A model fault suspends its other roots for at least 60 seconds.

## Optional Turbo evaluation

Omit Turbo entries outside scheduled private evaluation. Add `turboModelRoot` at the top level and use separate roots for `qwen-image-21-turbo-heretic`. Add a profile only for an independently accepted action. Each needs a UTC `windowEnds` timestamp such as `2026-01-01T12:00:00Z`. Install it at the start of the approved window and allow time to drain. The text service must remain masked and inactive.

For each action, set `evidenceHash` to the accepted report digest in `qualified-images/qwen-image-21-turbo-heretic-<action>.json`. Verify it against the actual `<evidence>/<UUID>/cold.json`. For count 1, set `source` to an object with `width` and `height` matching the two integers in `control.frames[0].dimensions`. Omit `source` for count 0. The fitted PNG must fit the accepted frame length. A parent consumes the only edit input.

## Prompt reference images

Set the optional top-level `visionRoot` to the local directory for `huihui-ai/Huihui-Qwen3-VL-4B-Instruct-abliterated` at revision `ce72a7c22aacb493fb94478de3bfbe834c61844a`. Include the tokenizer, Jinja chat template, processor configs, weight index and both safetensors shards. Verify all files against the archived manifest before enabling the model. The shard SHA-256 values are

```text
bbe234f80ac7e829b56b26028a893d9d266520a24132e8cde018986b778bc9f2  model-00001-of-00002.safetensors
b1dc38b900dba6dd2841882efb9112c078ad1c3efa186a85f557a7ee0a716cbd  model-00002-of-00002.safetensors
```

The runner uses the Spark comfy-env Python with CUDA, Transformers and Pillow in offline mode. Deploy deploy/describe.py alongside the app. No Ollama endpoint is required.

The owner selects **Prompt reference** in Library and chooses **Create prompt** on a saved image. The local worker takes the shared GPU lease and reads a verified PNG over stdin. If Spark is busy, retry after that image finishes. Review the editable description and select **Save to prompts**. Add the resulting prompt to Studio like any other saved prompt. The reference image does not go to the generation model. Back up before first launch as the server migrates the library to schema version 2.
