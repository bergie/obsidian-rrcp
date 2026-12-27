/**
 * URL cache: `var/cache/url.tsv` (proposal §3.4).
 * SPDX-License-Identifier: EUPL-1.2
 *
 * One row per cached document: `<url_hash>\t<url>`, sorted ascending by
 * hash so lookups can binary-search (proposal §3.4). Rows arrive from
 * fetch completion records; click-time lookups hash the canonicalized
 * URL with the same function the gateway uses.
 */
import { isEnoent } from "./fs.js";
import { WORKSPACE_PATHS } from "./workspace.js";

const HASH_RE = /^[0-9a-f]{16}$/;
const DECODER = new TextDecoder();
const ENCODER = new TextEncoder();

/**
 * Parses cache rows from TSV text. Rows with malformed hashes are dropped.
 * @param {string} text
 * @returns {Array<[string, string]>}
 */
function parseRows(text) {
	/** @type {Array<[string, string]>} */
	const rows = [];
	for (const line of text.split("\n")) {
		if (line.length === 0) continue;
		const sep = line.indexOf("\t");
		if (sep <= 0) continue;
		const hash = line.slice(0, sep);
		const url = line.slice(sep + 1);
		if (!HASH_RE.test(hash) || url.length === 0) continue;
		rows.push([hash, url]);
	}
	return rows;
}

export class UrlCache {
	/** @param {import('./fs.js').VaultFs} fs */
	constructor(fs) {
		this.fs = fs;
		this.path = `${WORKSPACE_PATHS.cacheDir}/url.tsv`;
	}

	/**
	 * Loads all cache rows, sorted by hash.
	 * @returns {Promise<Array<[string, string]>>}
	 */
	async entries() {
		let bytes;
		try {
			bytes = await this.fs.readFile(this.path);
		} catch (error) {
			if (!isEnoent(error)) throw error;
			return [];
		}
		return parseRows(DECODER.decode(bytes));
	}

	/**
	 * Inserts or updates one row, keeping the file sorted by hash.
	 * @param {string} hash
	 * @param {string} url
	 * @returns {Promise<void>}
	 */
	async upsert(hash, url) {
		if (!HASH_RE.test(hash)) {
			throw new Error(`invalid url hash: ${JSON.stringify(hash)}`);
		}
		if (url.length === 0) throw new Error("cached url must not be empty");
		const rows = await this.entries();
		const index = rows.findIndex(([existing]) => existing >= hash);
		if (index >= 0 && rows[index][0] === hash) {
			rows[index] = [hash, url];
		} else if (index >= 0) {
			rows.splice(index, 0, [hash, url]);
		} else {
			rows.push([hash, url]);
		}
		await this.writeAtomic(rows);
	}

	/**
	 * Binary-searches the cache for one hash.
	 * @param {string} hash
	 * @returns {Promise<string|null>} the cached URL, or null on a miss
	 */
	async lookup(hash) {
		const rows = await this.entries();
		let low = 0;
		let high = rows.length - 1;
		while (low <= high) {
			const mid = (low + high) >> 1;
			const [found, url] = rows[mid];
			if (found === hash) return url;
			if (found < hash) low = mid + 1;
			else high = mid - 1;
		}
		return null;
	}

	/**
	 * Writes the cache through a dotfile rename, so readers never see a
	 * half-written file.
	 * @param {Array<[string, string]>} rows
	 * @returns {Promise<void>}
	 */
	async writeAtomic(rows) {
		const text = `${rows
			.map(([hash, url]) => `${hash}\t${url}`)
			.join("\n")}${rows.length > 0 ? "\n" : ""}`;
		const tmp = `${WORKSPACE_PATHS.cacheDir}/.url.tsv.tmp`;
		await this.fs.writeFile(tmp, ENCODER.encode(text));
		await this.fs.rename(tmp, this.path);
	}
}
