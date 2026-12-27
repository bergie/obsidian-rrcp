# Changelog

## [Unreleased]

- Initial plugin skeleton with a settings tab, project scaffolding, and documentation.
- RNS storage adapter that persists the Reticulum engine state in the plugin data document.
- Reticulum transport with a leaf-node identity, a configurable list of WebSocket interfaces, and a status bar connection indicator.
- Identity provisioning at plugin load, with the node hash and public key shown and copyable in the settings tab for Dacar capability grants.
- Vault filesystem adapter implementing the RRCP FS contract over the vault, with every path kept inside the working root.
- RRCP workspace init in the vault: fetch spool routes, the envelope spool, the URL cache folder, and the read-later drop folder. The working folder is configurable.
- Spool message codec, ported from the gateway and byte-compatible in both directions.
- URL canonicalization and the 64-bit FNV-1a `url_hash`, matching the gateway's normalization.
- URL cache in `var/cache/url.tsv`, sorted ascending by hash for binary-search lookups.
- Fetch queue listener: `reader/fetch` job files with per-route sequence numbers in `spool/out/fetch/`, and a completion drain that caches `DONE` and `REVERIFY` documents and removes processed records from `spool/in/fetch/`.
- External link interception: a click on an `http`, `https`, `gemini`, or `bon` link queues a fetch job on a cache miss, deduplicated by canonical hash. The link itself opens normally. The gateway fetches; the plugin never touches the network for page retrieval.
- Non-intrusive completion notices for fetched, reverified, browser-gated, and failed fetches.
- File-sync share mounts over the vault filesystem: the `fetch-out` and `fetch-in` spool routes and the `gateway-books`, `gateway-doc`, `gateway-img`, and `gateway-opds` delivery areas, each with a persisted share index keyed on the device identity. Scans ride two cadences, so restarts do not re-version files and large area files stay off the fast path.
- Sync wire: the plugin is a self-contained RRCP node. It announces a transport destination, dials the configured rrcpd peer, pushes device-owned share changes as sync-delta jobs with self-minted Dacar caps, sends replay-safe sync-manifest jobs, and dispatches inbound commands through the §5 dispatcher. The namespace salt generates once and persists.
- WASM stamp engine (`@reticulum/wasm-stamper`): RNS 1.6.2 announce and request stamps stay enabled with sub-second mining and ~8 ms main-thread blocks, instead of tens of seconds of tab freeze on the WebCrypto default engine.
- Provisioning bundle: the settings tab copies a grants bundle — device owner hash, public key, namespace salt, and minted read and write grants on the fetch shares — for the gateway operator to provision rrcpd with.
- Gateway provisioning paste-in: the operator's bundle anchors the gateway owner under the shared trust-domain salt, mounts the provisioned delivery areas (`gateway-books`, `gateway-doc`, `gateway-img`, `gateway-opds`) on the wire, and verifies inbound caps from both owners.
- Content-sync receiving: inbound batches apply into the local content store (`content/web/`), and pooled articles materialize once each as notes in `read-later/new/` with frontmatter carrying the source URL from the cache and the pool revision.
- Release machinery aligned with obsidian-volvelle-annotations: EUPL license text, manifest version sync on `npm version`, rebased versions.json bookkeeping on release, and the author URL in the manifest.
- Reviewed release flow: releases publish under the bare version tag (the community directory convention) with build-provenance attestations.
