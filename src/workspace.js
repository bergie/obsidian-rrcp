/**
 * RRCP workspace inside the vault (proposal §3.2).
 * SPDX-License-Identifier: EUPL-1.2
 *
 * The working root holds the spool routes the gateway exchanges (fetch job
 * and completion files), the RRCP envelope spool managed by @reticulum/rrcp,
 * the URL cache, and the read-later drop folder for completed fetches.
 */
import { Spool } from "@reticulum/rrcp";

export const DEFAULT_ROOT = "RRCP";

/** Layout under the working root. */
export const WORKSPACE_PATHS = {
	spoolOutFetch: "spool/out/fetch",
	spoolInFetch: "spool/in/fetch",
	rrcpSpool: "rrcp-spool",
	cacheDir: "var/cache",
	readLaterNew: "read-later/new",
	books: "books",
	doc: "doc",
	img: "img",
	opds: "opds",
	state: "state",
	content: "content",
};

export class RrcpWorkspace {
	/**
	 * @param {import('./fs.js').VaultFs} fs rooted vault filesystem adapter
	 * @param {string} [root] working-root folder inside the vault
	 */
	constructor(fs, root = DEFAULT_ROOT) {
		this.fs = fs;
		this.root = root;
		this.spool = new Spool(WORKSPACE_PATHS.rrcpSpool, fs);
	}

	/**
	 * Creates the workspace tree. Idempotent: safe to run on every load.
	 * @returns {Promise<void>}
	 */
	async init() {
		for (const path of Object.values(WORKSPACE_PATHS)) {
			await this.fs.mkdir(path, { recursive: true });
		}
		await this.spool.ready;
	}
}
