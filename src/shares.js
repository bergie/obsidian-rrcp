/**
 * File-sync share mounts (profiles/file-sync.md §6, proposal §3.3).
 * SPDX-License-Identifier: EUPL-1.2
 *
 * The plugin mounts one share per synced folder, each with its own
 * SyncIndex and SyncEngine over the vault filesystem, mirroring the
 * gateway's mounts: the fetch routes exchange job and completion files
 * with the gateway's spool routes (share names `fetch-out` and `fetch-in`,
 * to be mounted on the gateway side too), and the delivery areas receive
 * the gateway's store shares (`gateway-books`, `gateway-doc`,
 * `gateway-img`, `gateway-opds`).
 *
 * The version-vector node name is this device's identity hash, so it stays
 * stable for the life of the identity. Indexes persist under `state/`
 * (gateway convention), so restarts do not re-version files. The wire leg
 * is the rrcpd transport daemon for now; an in-process conversation can
 * mount onto these engines later.
 */
import { isEnoent } from "./fs.js";
import { SyncEngine, SyncIndex } from "./rrcp-sync.js";
import { WORKSPACE_PATHS } from "./workspace.js";

const DECODER = new TextDecoder();

/** Route shares carry the fetch job exchange and scan on the fast cadence. */
const ROUTE_SHARES = new Set(["fetch-out", "fetch-in"]);

/** Delivery-area files can be large; the scanner skips bigger files. */
const AREA_FILE_LIMIT = 16 * 1024 * 1024;

/**
 * @typedef {Object} MountConfig
 * @property {string} share share name, identical on both peers
 * @property {string} root VaultFs-relative share root
 * @property {number} maxFileBytes scanner skip limit for this share
 */

/** @type {MountConfig[]} */
export const MOUNTS = [
	{
		share: "fetch-out",
		root: WORKSPACE_PATHS.spoolOutFetch,
		maxFileBytes: 65536,
	},
	{
		share: "fetch-in",
		root: WORKSPACE_PATHS.spoolInFetch,
		maxFileBytes: 65536,
	},
	{
		share: "gateway-books",
		root: WORKSPACE_PATHS.books,
		maxFileBytes: AREA_FILE_LIMIT,
	},
	{
		share: "gateway-doc",
		root: WORKSPACE_PATHS.doc,
		maxFileBytes: AREA_FILE_LIMIT,
	},
	{
		share: "gateway-img",
		root: WORKSPACE_PATHS.img,
		maxFileBytes: AREA_FILE_LIMIT,
	},
	{
		share: "gateway-opds",
		root: WORKSPACE_PATHS.opds,
		maxFileBytes: 1024 * 1024,
	},
];

/**
 * @typedef {Object} Mount
 * @property {string} share
 * @property {import('./rrcp-sync.js').SyncEngineInstance} engine
 * @property {boolean} route true for the fetch-route shares
 */

export class SyncMounts {
	/**
	 * @param {import('./fs.js').VaultFs} fs rooted vault filesystem
	 * @param {string} node version-vector node name (identity hash)
	 */
	constructor(fs, node) {
		this.fs = fs;
		this.node = node;
		/** @type {Mount[]} */
		this.mounts = [];
	}

	/**
	 * Boots the mounts: reloads persisted indexes when present, else starts
	 * fresh ones. Restart must not re-version unchanged files.
	 * @returns {Promise<void>}
	 */
	async load() {
		/** @type {Mount[]} */
		const mounts = [];
		for (const config of MOUNTS) {
			const persistPath = `${WORKSPACE_PATHS.state}/sync-${config.share}.ndb`;
			/** @type {import('./rrcp-sync.js').SyncIndexInstance} */
			let index;
			try {
				const bytes = await this.fs.readFile(persistPath);
				index = SyncIndex.parse(DECODER.decode(bytes));
				// The persisted header records the saving node's name; this
				// node's own counter key must be its own node name (rrcpd
				// convention).
				index.node = this.node;
			} catch (error) {
				if (!isEnoent(error)) throw error;
				index = new SyncIndex(
					config.share,
					config.root,
					this.node,
					0,
					config.maxFileBytes,
				);
			}
			const engine = new SyncEngine(
				index,
				config.root,
				this.fs,
				() => Math.floor(Date.now() / 1000),
				{ persistPath },
			);
			mounts.push({
				share: config.share,
				engine,
				route: ROUTE_SHARES.has(config.share),
			});
		}
		this.mounts = mounts;
	}

	/**
	 * Scans and persists every mounted share.
	 * @returns {Promise<void>}
	 */
	async scanAll() {
		for (const mount of this.mounts) {
			await mount.engine.scan();
			await mount.engine.persist();
		}
	}

	/**
	 * Scans only the fetch-route shares. The job exchange changes often and
	 * stays small, so it rides the fast cadence.
	 * @returns {Promise<void>}
	 */
	async scanRoutes() {
		for (const mount of this.mounts) {
			if (!mount.route) continue;
			await mount.engine.scan();
			await mount.engine.persist();
		}
	}

	/**
	 * Scans only the delivery-area shares. Their files can be large, so the
	 * scan rides a slow cadence.
	 * @returns {Promise<void>}
	 */
	async scanAreas() {
		for (const mount of this.mounts) {
			if (mount.route) continue;
			await mount.engine.scan();
			await mount.engine.persist();
		}
	}
}
