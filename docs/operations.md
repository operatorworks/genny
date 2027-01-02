# Private operations

## Before deployment

Use the approved SSH alias only for administration. Check Linux aarch64, GB10, free storage, the pinned Node and npm versions with `uname -sm`, `nvidia-smi`, `df -h`, `node -v` and `npm -v`. On the host build the checked release with `npm ci && npm run build` and verify `node --input-type=module -e "import 'sharp'; import 'node:sqlite'"`. Switchboard is packed from b13f1fbcf1a2f220620c14e19c0d3f36ccb16216. In the separate Spark checkout at 94532f543eac3dfb26c422f33212a6f48c6bd6d9 run `python3 -BS -m unittest discover -s spark/worker`. Leave Crew services untouched.

Schedule exclusive inference time before any probe. Verify manifests, isolated runtime, shared lease, memory threshold and disk with the operator. Configure [profiles](profiles.md). With the matching Spark environment and dedicated state and evidence pair for each N, run `OP_SPARK_E2E=1 python3 spark/runtime/qualify.py --model qwen-image-21` for generate in root 1. Repeat with N ordered `--input FILE` arguments for N from 1 to 10 in their respective roots. Inspect outputs and describe results. Never overwrite a count with another. Leave Turbo absent unless separately accepted per upstream README.

## Service

Install the built release at /opt/genny/current with pinned tools at /opt/node/bin. Use deploy/genny.service and an operator-owned /etc/genny/environment setting GENNY_OWNER to one exact proxy principal, GENNY_ORIGIN to the private HTTPS origin without trailing slash and GENNY_PROFILES to the absolute JSON path. GENNY_TIMEOUT_MS defaults to 900000. Restrict the genny-proxy group to the service and proxy. Give the service only necessary rights to runtime state, models, GPU and lock. Never serve data, evidence, model or worker directories. Run only under systemd with control-group cleanup. Do not run a second unit during restart.

The proxy must authenticate every request, reject other principals, strip all client X-Genny-Owner headers, inject the authenticated principal as X-Genny-Owner and preserve Origin. Forward only to /run/genny/api.sock. Disable buffering for /api/v1/events. Keep CORS disabled. Verify anonymous and foreign-origin requests to images, events and POSTs fail and private responses are never cached. Verify ordinary users cannot connect to the socket. A production proxy must never accept the test principal.

## Acceptance

On a disposable Linux user account with systemd and the built release run `bash tests/systemd.sh`. It kills a service and separately exercises the watchdog while a detached process holds a fake lease. Require both drills to pass before live use. After a crash inspect interrupted attempts and quarantined job directories privately. Retry only after checking the cgroup is empty.

For private live testing use a disposable owner library. Set GENNY_FIXTURES to a JSON object containing ordered arrays of asset UUIDs for character (4), scene (3), outfit (1) and object (1). Set GENNY_COOKIE privately to the short-lived authenticated proxy cookie, GENNY_ORIGIN and GENNY_DATA locally on the host. Run `OP_SPARK_E2E=1 node tests/live.mjs` during the approved window. Repeat with GENNY_TURBO=1 only for separately enabled evaluation actions. Record reported revision, elapsed times, sampled peak data usage and human verdict for each batch. Inspect identity, posture, scene, meaningful diversity, parent preservation, requested change and acceptable latency. Stop release for lost roles, duplicates, unusable latency or any failed isolation or recovery check. Revisit seed strategy if diversity fails.

## Restore and rollback

Block new writes at the proxy, let active jobs finish, then stop the unit. Back up genny.sqlite with SQLite .backup and copy the corresponding blobs directory while stopped. Before migration test an isolated restore using matching release and private paths, verify integrity_check and reopen history and images with dispatch paused. Only collect verified unreferenced files offline after backup. To roll back keep newer data separately, restore release and matching snapshot together and verify before reopening. The first release can stay offline. Leave GPU qualification unchanged.

## Private NetBird gateway

The user-service deployment keeps inference, SQLite and images on Spark. Only the stateless gateway runs in k3s. Use a dedicated owner-only directory under ~/genny, a lingering user manager and pinned Node in ~/.local/bin. Install the release in ~/genny/release. Copy deploy/genny-user.service to ~/.config/systemd/user/genny.service and deploy/genny-proxy.service alongside it. Keep ~/genny/run and ~/genny/tls mode 0700 and ~/genny/service.env mode 0600. In that file set absolute GENNY_DATA, GENNY_SOCKET, GENNY_PROFILES, GENNY_TLS and the HTTPS GENNY_ORIGIN, one GENNY_OWNER for the authenticated devices group, and GENNY_BIND to the Spark private LAN address only.

Create a dedicated TLS server key and certificate (server.key and server.crt, DNS SAN genny-backend, serverAuth) at Spark and a separate client key and certificate (client.key and client.crt, clientAuth) at infra-control. Use self-signed ECDSA P-256 endpoints, exchanged public certificates and restricted private keys. The proxy pins client.crt and nginx verifies server.crt. Keep both public certificates and only the server key under GENNY_TLS. Provision the gateway-mtls Secret in the dedicated namespace from both public certificates and only the client key. Never put private keys in Helm values. Rotate before either certificate expires, exchange new public certificates, update the Secret and restart both gateway deployments during a drained maintenance window.

Install deploy/gateway with Helm in the dedicated namespace with sparkIP and domain values. The ClusterIP allows only the NetBird router. Configure a single host resource for this ClusterIP /32 on the apartment network and a private HTTPS service using only the owner's device group, preserving host and path. Do not expose an Ingress or NodePort. Membership of that group grants full access. Check membership before granting access and when adding devices. Require private GET success from an authorized Mac, public-path 403, foreign Origin denial, anonymous Unix socket denial and rejection of direct LAN clients without the certificate. Check that SSE returns ready and actual progress. After a ClusterIP or LAN address change update the matching resource or chart and reverify. To withdraw access disable this NetBird service first, then drain, stop the proxy and studio, and retain the data and certificate material privately.

On a NetBird-authorized Mac, set GENNY_NETBIRD=1 instead of supplying a cookie to tests/live.mjs. Set GENNY_HOST to the SSH target for read-only storage sampling, GENNY_DATA to the remote data root and supply the normal fixture IDs. Only launch against a disposable fixture set during an approved GPU window.

## Spark memory reserve

Set `GENNY_RESERVE_GIB=35` in the server environment on Linux to target 35 GiB available to other processes. The guard reads MemAvailable from /proc/meminfo, which includes reclaimable cache. It leaves a tile queued until an additional 36 GiB is available for generation or 50 GiB for editing. These budgets include a margin over measured 512 px GB10 peaks of 32.5 GiB and 45.8 GiB. Recheck the budgets when changing weights, resolution or runtime. The worker's own admission threshold and shared exclusive lease still apply.

During inference the server checks every 250 ms. A reading below the reserve plus 1 GiB or a missing reading stops the worker and triggers the normal systemd recovery path. Review and retry the interrupted tile after memory recovers. Sampling cannot guarantee a hard floor during sudden allocations by this or other services. Leave the variable unset on development hosts without Linux memory accounting.

### GB10 concurrency measurements

One pair of independent 512 × 512 text-to-image prompts ran under a single exclusive GPU lease using two isolated Comfy processes. Each process loaded its own weights. The paired test ran in a temporary systemd unit with swap disabled for its workers. The table shows wall time for two images, with sequential estimates calculated from one timed cold generation per profile.

| Profile | Sequential estimate | Concurrent pair | Minimum host MemAvailable during pair |
| --- | ---: | ---: | ---: |
| Qwen Image 2.1, 25 steps | 88.2 s | 99.0 s | 45.47 GiB |
| Turbo Heretic, 8 steps | 68.2 s | 43.87 s | 45.49 GiB |

These are single samples. Earlier paired runs hit swap pressure, and the host nearly exhausted swap even with swap disabled for the benchmark workers. Three independent generations would exceed the 35 GiB reserve at the observed working sets. Production keeps one worker, half the two demonstrated concurrent workers. The pinned per-image launcher takes an exclusive lock. To use two Turbo workers in production, qualify a paired launcher that holds that same lease for both children and their cleanup. Do not replace the shared lock with separate lock files.

### Offline pose extraction

Use Python 3.12 on Linux aarch64 with mediapipe==0.10.18, numpy<2 and opencv-contrib-python<4.12. Set GENNY_POSE_PYTHON to the interpreter and GENNY_POSE_MODEL to the absolute path of [Full float16 v1](https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_full/float16/1/pose_landmarker_full.task). Verify SHA-256 5134a3aad27a58b93da0088d431f366da362b44e3ccfbe3462b3827a839011b1. Before startup, run the following on an oriented test PNG. The worker checks both pins offline.

```sh
"$GENNY_POSE_PYTHON" -IB deploy/pose.py "$GENNY_POSE_MODEL" < "$PRIVATE_TEST_PNG"
```

Check for zero to four arrays of 33 nullable observations. Image coordinates can fall outside the source. Each person has a separate hip-relative world frame. The fourth person signals overflow. Requests run one at a time with a 30 second limit. A failure leaves the manual editor available. Extraction runs only on explicit requests. The Spark CPU screen reproduced all annotated trial coordinates with the deployed worker script. See [the measurement protocol](heretic-binding.md).

## Schema 5 release

Drain both queues and stop the service before copying the complete data root including SQLite sidecars, the matching release and all environment and model configuration. Verify a disposable restore with the old executable, integrity and foreign key checks, and library reads. Versions 1–4 require a fresh root. Schema 5 stores 3D rigs, the saved camera and composition-v9 targets. Preserve the previous binary and database together, including its gateway configuration. Deploy proxy.mjs and proxy-headers.mjs together. Verify direct and cross-site links to /#/library with an authorized browser. Keep the old data offline. The new library starts empty. Switch the release atomically while stopped and check profiles, routes, worker and new database before opening access. To roll back, drain and stop again, isolate new data, restore the matching config, release and old data root, then verify library reads and queue status. Never cross-open the two databases.

The service requires one non-delegated systemd control group, `KillMode=control-group` and `Restart=on-failure`. The disposable drill also cancels generation during the second tile and cancels a running description. Both leave a detached descendant holding the test lease. Require confirmed exit, a free lock, no overlap, preserved review and progress on unrelated work. Record stop and reconnect times separately. A cancellation commits intent before signalling. The replacement process settles it after cleanup. Other ambiguous attempts become interrupted. If a worker survives, stop dispatch and verify containment before restarting. Clean orphaned job directories only offline after every worker has stopped. Keep shared blobs intact.

## Schema 6 image library

Only an empty root or schema 5 can upgrade to schema 6. Versions 1–4 and newer unknown schemas are refused. Never change the version number to bypass this check. Schema 4 mapped poses have a different scene format.

Drain generation and description jobs, stop writers and copy the complete private root, including sidecars, blobs, release and configuration. Reopen a disposable restore with the matching old release first. Run the new Store on a separate copy. Compare ordered asset IDs, sequence numbers, archive flags, image reads, batch snapshots, prompts and profiles. Require SQLite integrity_check to return ok and foreign_key_check to return no rows. Stop on any mismatch.

Switch web and server together while access is closed. On a disposable library verify an uploaded label and tags after reopening and reuse twice per destination. Expect one original, three references and one blob. Check the live library and queues before reopening access. Keep labels, tags, searches and image contents out of diagnostics. For rollback stop writers again, preserve the new root separately and restore the matching old root, release and configuration as a unit.

## Schema 7 saved poses

Upgrade schema 5 or 6 using the same drain, backup and disposable restore procedure as schema 6 above. A fresh root applies both migrations. Migration 007 adds saved_poses without copying assets or previous batches. Compare existing tables and blobs with the stopped snapshot, verify integrity and foreign keys, and read /api/v1/poses before reopening access. Roll back with the matching older database, blobs, service configuration and executable together. Preserve later writes separately and reconcile them before reverting.
