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

Set `visionManifestHash` to the lowercase SHA-256 of the exact bytes of `visionRoot/manifest.json`. Generate it from the independently verified, read-only installation. The JSON array contains one object per regular file except the manifest itself, including the complete tokenizer, config, template, processor and checkpoint contents. Each object has a normalized relative `path`, integer byte `size` and lowercase hex `sha256`. A local example for an already verified directory follows.

```sh
cd "$VISION_ROOT"
python3 - <<'PY'
from pathlib import Path
import hashlib, json
root = Path(".")
files = []
for p in sorted(root.rglob("*")):
    if p.is_symlink():
        raise ValueError("Copy real files into the checkpoint directory")
    if p.is_file() and p != Path("manifest.json"):
        with p.open("rb") as f:
            files.append(dict(path=p.as_posix(), size=p.stat().st_size,
                              sha256=hashlib.file_digest(f, "sha256").hexdigest()))
Path("manifest.json").write_text(json.dumps(files, indent=2))
PY
sha256sum manifest.json
```

Use Python 3.11 or later for this command. Lock down the directory before starting Genny. Background verification streams every file. The private `GET /api/v1/vision` returns availability independently of generation. Record the service restart time and the time until this endpoint reports available separately. Any change to file identity, size or change time invalidates verification. The manifest, deployed Python script and wire version determine the frozen extractor revision. A changed revision requires a new extraction. Restore the original installation for pending tasks or cancel them and start fresh. A task can finish after source archival. Restore that source before saving or copy the text to a manual prompt.

## Reference role release evidence

**Private deployment approved for trials.** Owner scoring is pending. No role has passed visual qualification. The following table records the scope of the outstanding private trials. Every row has zero scored candidate tiles. A successful transport test cannot establish likeness or visual accuracy.

| Role | Candidate representation | Decision pending evidence |
| --- | --- | --- |
| Character | Photo | Hold for identity and donor-conflict trials |
| Pose | One prepared composite | Turbo Heretic count 1 edit only. Check the [binding trial](heretic-binding.md) |
| Scene | Photo | Hold for setting and background leakage |
| General | Whole-image text | Hold for comparison with manual intent |
| Outfit | Text and isolated photo | Hold both for cut, pattern and identity |
| Body | Text | Hold for proportions and build |
| Expression | Text | Hold for facial movement and identity |
| Composition | Text | Hold for framing and placement |
| Artistic style | Copied technique text, with a display name stored in the draft | Hold for technique and texture |
| Lighting | Text | Hold for direction and softness |
| Hair | Text | Hold for length and texture |
| Object | Text and isolated photo | Hold both for shape, material and identity |
| Palette | Text | Hold for color and relative coverage |

Run the [private benchmark](reference-benchmark.md) in a disposable deployment. Include a conflicting scene donor with and without competing general prose, a profile versus equivalent manual selections, and a combined character, scene, outfit and expression. Check a Turbo draft followed by a base edit only when separately qualified. Use two independent cases per representation with four fixed directions and matched controls. Require both target cues on at least six of eight tiles and an improvement of two over control, seven identity matches where present, zero donor substitutions, at most one unwanted secondary cue and at most one lost identity match versus control. Repeat ambiguous or ceiling cases. Prefer text unless an isolated photo demonstrates an exact-detail benefit. Remove failed paths before release and retain historical replay.

The current vision admission floor is the same 36 GiB above the 35 GiB reserve as generation. Before rollout measure multiple cold and warm runs, including a large allowed image. Raise the vision allowance to at least the rounded-up peak drop plus 4 GiB if greater. Repeat qualification after changes. Stop on any reserve breach, lost isolation or guard activation.

### Private Spark trial on 2026-12-29 UTC

The owner approved deploying `8af7d6b` before visual scoring. The pinned worker matched `94532f5`. The staged build reported all eleven base input counts and text-only Turbo ready. Two restore passes each validated 16 batches and 62 blobs. After service start, one-second polling first observed the private API at 1.0 seconds and vision readiness at 8.1 seconds. Studio's served HTML, CSS and JavaScript matched the build. These observations describe one rollout.

We ran the deployed queue against a separate SQLite database and blob directory on the same Spark with the shared GPU lock. Each extraction launched a fresh process. Repeated runs could reuse filesystem caches. We did not flush them. The fixture was a synthetic geometric image. After the first large-image failure, diagnostic runs added child-process logging in a separate copy. The live service was unchanged.

| Style input | Successful attempts | Successful latency | Failed attempts |
| --- | --- | --- | --- |
| 512 × 512 | 2 of 2 | 42.9–43.5 s | None |
| 5000 × 5000 | 2 of 4 | 40.4–42.7 s | 3.4 s and 4.0 s |

Both large-image failures remain unexplained. One diagnostic run recorded a worker exit code of 1. Later runs succeeded with the same input. Reproduce this failure before claiming reliable large-image support.

Across those six attempts we sampled Linux MemAvailable every 100 ms during queue execution. The largest observed drop was 14.16 GiB rounded up to hundredths. The lowest reading was 89.1 GiB. The formula gives 19 GiB before the 36 GiB minimum. Retain the 36 GiB allowance above the 35 GiB reserve pending further trials. Sampling can miss shorter peaks.

A general extraction returned text, but live work arrived during the run. The isolation check halted the trial and we excluded that sample. Resume in an exclusive window with a disposable library and private fixtures. Controlled cold and warm measurements, the remaining extraction roles, paired generations and blind owner scoring are still pending. No visual threshold or comparison between image and text representations has been established.

### M4 Max compatibility trial on 2026-12-29 UTC

This trial used an isolated copy of Genny at `8af7d6b`, a 64 GiB M4 Max, PyTorch 2.14.1 and Transformers 5.27.1. We verified the copied vision checkpoint and three base model components against the Spark manifests. The macOS worker used CPU BF16 with eight threads. The production service, CUDA checks and Linux admission policy were unchanged.

Two initial Metal loads stopped under memory pressure. System swap usage rose from approximately 4.5 GiB to 6.6 GiB. The following CPU runs used Genny's queue and a separate database. A fresh process read the same synthetic geometric scene for each extraction. Sampling at roughly one second showed no further swap growth during those CPU extractions.

| Input | Completed | Time from queue tick to completion |
| --- | --- | --- |
| 512 × 512, one per prompt role | 10 of 10 | 19.0–29.8 s |
| 5000 × 5000, artistic style | 2 of 2 | 74.2 s and 79.6 s |

All twelve returned nonempty text. The three style responses matched exactly. This fixture contains no people. It checks transport and repeatability, and cannot establish the accuracy of appearance descriptions or explain the two earlier Spark failures.

We also ran one text-only pair with the original base weights, 512 × 512 output, 25 Euler steps, simple scheduler, CFG 4, a shared seed and the first of four fixed directions. Both requests used Genny's recipe resolver and prompt compiler. Only the treatment included the extracted style text. Neither sent source pixels. We used the pinned worker's graph settings and ComfyUI `25c0ed2` nodes directly. This bypassed Spark's CUDA launcher and the live benchmark API.

An initial encoder load triggered the local swap guard. We then bound the encoder and diffusion parameters directly to file-backed tensors and ran encoding, sampling and decoding in separate CPU processes. Swap use stayed near 7.4 GiB during this pass. Sampling took 334 seconds for the control and 343 seconds for the treatment. Both outputs decoded as distinct, nonblank PNGs. Visual inspection showed a more graphic rendering and changed framing in the treatment. This single unblinded pair provides no owner score, identity check or evidence of isolated style control.
