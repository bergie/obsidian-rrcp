/**
 * Browser-safe sync-engine imports from @reticulum/rrcp.
 * SPDX-License-Identifier: EUPL-1.2
 *
 * The published package's exports map only exposes the package root, which
 * does not re-export the sync engine (SPEC.md §6, profiles/file-sync.md) —
 * the same gap volvelle-gateway bridges with its rrcp-sync shim. Import the
 * sync sources by file path here, so esbuild bundles them without the Node
 * adapter (the node:fs/promises alias stub keeps the bundle mobile-safe).
 * Replace with package exports once upstream ships a browser-safe entry.
 *
 * The package ships no type declarations for the sync sources, so the
 * re-exports below carry a hand-maintained type surface (same contract as
 * src/rrcp.d.ts). Keep it in step with the sync API the plugin uses.
 *
 * Everything sync-related the plugin uses must come through this module.
 */

// @ts-expect-error — no declarations shipped for the package sources.
import * as contentSource from "../node_modules/@reticulum/rrcp/src/content.js";
// @ts-expect-error — no declarations shipped for the package sources.
import * as engineSource from "../node_modules/@reticulum/rrcp/src/sync/engine.js";
// @ts-expect-error — no declarations shipped for the package sources.
import * as indexSource from "../node_modules/@reticulum/rrcp/src/sync/index.js";

/**
 * One share index entry (sync/index.js FileEntry).
 *
 * @typedef {Object} SyncFileEntry
 * @property {string} path share-relative path
 * @property {string} sha256 content digest, empty string as tombstone marker
 * @property {number} mtime seconds
 * @property {number} size bytes
 * @property {Record<string, number>} ver version vector, node → counter
 * @property {boolean} deleted true when the entry is a tombstone
 */

/**
 * A loaded share index.
 *
 * @typedef {Object} SyncIndexInstance
 * @property {string} share share name
 * @property {string} root share root
 * @property {string} node version-vector node name
 * @property {number} seq share sequence for replay-safe manifests
 * @property {Record<string, SyncFileEntry>} entries path → entry
 * @property {() => void} bumpSeq advance the share sequence
 * @property {() => string} serialize ndb serialization for persistence
 */

/**
 * SyncIndex constructor: `new SyncIndex(share, root, node, seq?, maxFileBytes?,
 * ignore?, entries?)`, plus `SyncIndex.parse(text)` for persisted reloads.
 *
 * @typedef {{ new (share: string, root: string, node: string, seq?: number, maxFileBytes?: number, ignore?: string[] | null, entries?: Record<string, SyncFileEntry>): SyncIndexInstance, parse(text: string): SyncIndexInstance }} SyncIndexStatic
 */

/**
 * @typedef {Object} SyncManifestDecision
 * @property {string[]} pull paths to request from the peer
 * @property {Uint8Array} delta outbound delta batch payload
 * @property {string[]} conflicts paths needing conflict resolution
 */

/**
 * One scanner pass result (sync/scanner.js ScanResult).
 *
 * @typedef {Object} SyncScanResult
 * @property {string[]} changed paths that are new or changed locally
 */

/**
 * A sync engine bound to one share.
 *
 * @typedef {Object} SyncEngineInstance
 * @property {SyncIndexInstance} index the share index
 * @property {() => Promise<SyncScanResult>} scan walk the share root, bump entries
 * @property {() => Promise<void>} persist atomically write the index
 * @property {() => Uint8Array} manifestPayload sync-manifest payload bytes
 * @property {(payload: Uint8Array) => Promise<SyncManifestDecision>} receiveManifest
 * @property {(paths: string[]) => Promise<Uint8Array>} buildPullDelta
 * @property {(entries: string[]) => Promise<Uint8Array>} buildPushDelta
 * @property {(payload: Uint8Array) => Promise<unknown>} applyDelta
 */

/**
 * SyncEngine constructor: `new SyncEngine(index, root, fs, now?, options?)`.
 *
 * @typedef {{ new (index: SyncIndexInstance, root: string, fs: unknown, now?: number | (() => number), options?: { persistPath?: string | null }): SyncEngineInstance }} SyncEngineStatic
 */

const typedEngine =
	/** @type {{ SyncEngine: SyncEngineStatic, buildManifest: (entries: SyncFileEntry[]) => Uint8Array, parseManifest: (payload: Uint8Array) => SyncFileEntry[] }} */ (
		/** @type {any} */ (engineSource)
	);
const typedIndex =
	/** @type {{ SyncIndex: SyncIndexStatic, Verdict: Record<string, string>, ShareIndexError: typeof Error }} */ (
		/** @type {any} */ (indexSource)
	);

export const SyncEngine = typedEngine.SyncEngine;
export const buildManifest = typedEngine.buildManifest;
export const parseManifest = typedEngine.parseManifest;
export const SyncIndex = typedIndex.SyncIndex;
export const Verdict = typedIndex.Verdict;
export const ShareIndexError = typedIndex.ShareIndexError;

/**
 * One content-sync block (content.js BatchBlock).
 *
 * @typedef {Object} ContentBlock
 * @property {string} kind slot | event | item | article
 * @property {Record<string, string>} fields header fields (url_hash, rev, …)
 * @property {Uint8Array} payload record bytes
 */

/**
 * Client-side content store for content-sync batches (§4.1).
 *
 * @typedef {Object} ContentStoreInstance
 * @property {(payload: Uint8Array) => Promise<{slots: number, events: number, items: number, articles: number, stale: number, invalid: number, refs: number}>} applyBatch
 */

const typedContent = /** @type {{
	ContentStore: { new (root: string, options?: { fs?: unknown, now?: number | (() => number) }): ContentStoreInstance },
	parseBatch: (payload: Uint8Array) => { blocks: ContentBlock[], refs: Array<[string, string]> },
}} */ (/** @type {any} */ (contentSource));

/** The content-sync client store. */
export const ContentStore = typedContent.ContentStore;
/** Parses a batch stream into blocks and the refs manifest. */
export const parseContentBatch = typedContent.parseBatch;
