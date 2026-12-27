# Proposed Work Document: Obsidian Reticulum RRCP Sync & Spooler Plugin

## 1. Objective
Implement a local transport and spooling gateway inside Obsidian. This gateway connects to Reticulum. It synchronizes notes and manages deferred web fetches using the RRCP protocol.

## 2. Key Responsibilities
* Establish a Reticulum network connection over WebSockets.
* Run the `@reticulum/rrcp` spool and folder sync engine inside the Obsidian runtime.
* Provide an injectable filesystem adapter that maps RRCP operations to the Obsidian vault.
* Intercept link clicks in Obsidian to look up cached copies or queue fetch requests.

## 3. Detailed Scope

### 3.1 Reticulum Connectivity
* Use the `@reticulum/core` package.
* Connect to a configured Reticulum WebSocket server.
* Register a leaf-node identity for the active Obsidian client.

### 3.2 Injectable Filesystem Adapter
* Implement the async `FS` interface of `@reticulum/rrcp` using the Obsidian `app.vault` API.
* Map filesystem tasks (`mkdir`, `readdir`, `readFile`, `writeFile`, `appendFile`, `stat`, `unlink`, `rename`) to Obsidian's abstract filesystem.
* Ensure all files and directories stay inside the designated working root of the vault.

### 3.3 Folder Synchronization
* Synchronize designated vault folders (e.g. `notes/` and `read-later/`) over Reticulum.
* Use the `file-sync` and `content-sync` profiles of RRCP.
* Reconcile local and remote changes. Resolve conflicts by preserving both versions with conflict names.

### 3.4 Deferred Fetch Pipeline
* Intercept external link click events (e.g., `https://`, `gemini://`, `bon://`).
* Check for local cached copies by reading `var/cache/url.tsv`.
* If a cached copy is missing, write a fetch job message to `spool/out/fetch/` using the `reader/fetch` schema.
* Display standard toast notifications (e.g., "Queued via spool").
* Process completed fetches. Write the retrieved Markdown documents to the `read-later/new/` directory.

---

## 4. Work Items

- [x] **Phase 1: Setup and Basic Connectivity**
  - [x] Create the Obsidian plugin scaffolding.
  - [x] Integrate `@reticulum/core` using an esbuild build script.
  - [x] Add a settings tab to configure the Reticulum WebSocket server URL and user identity.
  - [x] Verify websocket connection status and display it in the Obsidian status bar.

- [x] **Phase 2: Filesystem Adapter and Spooler**
  - [x] Implement the custom `FS` interface wrapping `app.vault`.
  - [x] Port and bundle `@reticulum/rrcp` into the plugin.
  - [x] Initialize the local `spool/` directory structure within the Obsidian vault.
  - [x] Implement the `rrcp` queue listener to process outbound fetch jobs.

- [x] **Phase 3: Link Resolution and Interception**
  - [x] Monitor click events on external links within Obsidian views.
  - [x] Parse and canonicalize clicked URLs.
  - [x] Perform binary search queries on `var/cache/url.tsv`.
  - [x] Create and write `spool/out/fetch/<seq>.msg` files on cache misses.
  - [x] Trigger non-intrusive notifications inside Obsidian when files finish downloading.

- [x] **Phase 4: Folder Sync Integration**
  - [x] Register folder shares for bidirectional sync using the `file-sync` profile.
  - [ ] Test sync operations between Obsidian and a remote boat/shore node over a Reticulum WebSocket bridge.

## 5. Implementation Status

All four phases are implemented in the plugin. The plugin is a self-contained RRCP node: it provisions a leaf-node identity, announces a transport destination, and speaks the §4.1 Link/Request/Resource convergence layer and the §5 dispatcher directly to a peer `rrcpd` on the gateway side. No local transport daemon is needed.

Landed scope beyond the original phases:

- Multiple Reticulum interfaces (WebSocket first; other transports later on desktop).
- The WASM stamp engine, so RNS 1.6.2 announce stamps stay on without freezing the tab.
- Content-sync receiving: inbound batches apply into a local content store and pooled articles materialize once each as notes in `read-later/new/`.
- A two-direction provisioning flow: the settings tab copies a grants bundle (device trust root plus fetch-share tokens) for the gateway operator, and accepts the operator's bundle back to mount the gateway-owned delivery areas.

Open items:

- The gateway must mount the `fetch-out` and `fetch-in` shares on its side (upstream change in volvelle-gateway, flagged not made).
- Upstream flag: `requiredRelation("content-sync")` returns null, so content-sync jobs dispatch on link trust alone, without Dacar verification.
- Phase 4's live test needs a manual Obsidian load against the configured gateway; every layer is covered by smoketests, but no real traffic has flowed yet.
