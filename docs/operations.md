# Private operations

## Before deployment

Use the approved SSH alias only for administration. Check Linux aarch64, GB10, free storage, the pinned Node and npm versions with `uname -sm`, `nvidia-smi`, `df -h`, `node -v` and `npm -v`. On the host build the checked release with `npm ci && npm run build` and verify `node --input-type=module -e "import 'sharp'; import 'node:sqlite'"`. Switchboard is packed from b13f1fbcf1a2f220620c14e19c0d3f36ccb16216. In the separate Spark checkout at 94532f543eac3dfb26c422f33212a6f48c6bd6d9 run `python3 -BS -m unittest discover -s spark/worker`. Leave Crew services untouched.

Schedule exclusive inference time before any probe. Verify manifests, isolated runtime, shared lease, memory threshold and disk with the operator. Configure [profiles](profiles.md). With the matching Spark environment and dedicated state and evidence pair for each N, run `OP_SPARK_E2E=1 python3 spark/runtime/qualify.py --model qwen-image-21` for generate in root 1. Repeat with N ordered `--input FILE` arguments for N from 1 to 10 in their respective roots. Inspect outputs and describe results. Never overwrite a count with another. Leave Turbo absent unless separately accepted per upstream README.

## Service

Install the built release at /opt/genny/current with pinned tools at /opt/node/bin. Use deploy/genny.service and an operator-owned /etc/genny/environment setting GENNY_OWNER to one exact proxy principal, GENNY_ORIGIN to the private HTTPS origin without trailing slash and GENNY_PROFILES to the absolute JSON path. GENNY_TIMEOUT_MS defaults to 900000. Restrict the genny-proxy group to the service and proxy. Give the service only necessary rights to runtime state, models, GPU and lock. Never serve data, evidence, model or worker directories. Run only under systemd with control-group cleanup. Do not run a second unit during restart.

The proxy must authenticate every request, reject other principals, strip all client X-Genny-Owner headers, inject the authenticated principal as X-Genny-Owner and preserve Origin. Forward only to /run/genny/api.sock. Disable buffering for /api/v1/events. Keep CORS disabled. Verify anonymous and foreign-origin requests to images, events and POSTs fail and private responses are never cached. Verify ordinary users cannot connect to the socket. A production proxy must never accept the test principal.

## Acceptance

On a disposable Linux user account with systemd and the built release run `bash tests/systemd.sh`. It kills a service and separately exercises the watchdog while a detached process holds a fake lease. Require both drills to pass before live use. After a crash inspect interrupted attempts and quarantined job directories privately. Retry only after checking the cgroup is empty.

For private live testing use a disposable owner library. Set GENNY_FIXTURES to a JSON object containing character, pose and scene arrays of three ordered asset UUIDs each. Set GENNY_COOKIE privately to the short-lived authenticated proxy cookie, GENNY_ORIGIN and GENNY_DATA locally on the host. Run `OP_SPARK_E2E=1 node tests/live.mjs` during the approved window. Repeat with GENNY_TURBO=1 only for separately enabled evaluation actions. Record reported revision, elapsed times, sampled peak data usage and human verdict for each batch. Inspect identity, posture, scene, meaningful diversity, parent preservation, requested change and acceptable latency. Stop release for lost roles, duplicates, unusable latency or any failed isolation or recovery check. Revisit seed strategy if diversity fails.

## Restore and rollback

Block new writes at the proxy, let active jobs finish, then stop the unit. Back up genny.sqlite with SQLite .backup and copy the corresponding blobs directory while stopped. Before migration test an isolated restore using matching release and private paths, verify integrity_check and reopen history and images with dispatch paused. Only collect verified unreferenced files offline after backup. To roll back keep newer data separately, restore release and matching snapshot together and verify before reopening. The first release can stay offline. Leave GPU qualification unchanged.
