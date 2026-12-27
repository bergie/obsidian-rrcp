/**
 * Fetch queue listener (proposal §3.2).
 * SPDX-License-Identifier: EUPL-1.2
 *
 * Outbound: allocates a per-route sequence, writes one `reader/fetch` job
 * file per URL to `spool/out/fetch/` — the route the gateway drains
 * (docs/reader.md §9.1). Inbound: drains `reader/fetch-status` completion
 * records from `spool/in/fetch/`, caches DONE and REVERIFY documents in the
 * URL cache, and removes processed files.
 */
import { UrlCache } from "./cache.js";
import { isEnoent } from "./fs.js";
import { MSG_MAX_PENDING, parseMsgFile, serializeMsgFile } from "./msgfile.js";
import { canonicalUrlHash } from "./urlcanon.js";
import { WORKSPACE_PATHS } from "./workspace.js";

const SEQ_RE = /^\d{8}$/;
const DECODER = new TextDecoder();
const ENCODER = new TextEncoder();

/**
 * @typedef {Object} FetchCompletion
 * @property {string} seq
 * @property {string} urlHash
 * @property {string} url
 * @property {string} state
 * @property {string} rev
 * @property {string} reason
 */

/** @param {number} value @returns {string} */
function padSeq(value) {
	return String(value).padStart(8, "0");
}

export class FetchQueue {
	/**
	 * @param {import('./fs.js').VaultFs} fs rooted vault filesystem
	 * @param {{ randomId?: () => string }} [options]
	 */
	constructor(fs, options = {}) {
		this.fs = fs;
		this.cache = new UrlCache(fs);
		this.outDir = WORKSPACE_PATHS.spoolOutFetch;
		this.inDir = WORKSPACE_PATHS.spoolInFetch;
		this.randomId =
			options.randomId ??
			(() => crypto.randomUUID().replaceAll("-", "").slice(0, 16));
	}

	/**
	 * Queues one fetch job. The URL is stored as tapped; the gateway
	 * canonicalizes it and computes the url_hash (NormalizeUrl, reader.md §4).
	 * @param {string} url
	 * @param {string} [kind] fetch route kind: article, book, opds, or image
	 * @returns {Promise<{seq: string, id: string, url: string, kind: string}>}
	 */
	async enqueueFetch(url, kind = "article") {
		if (url.length === 0) throw new Error("fetch url must not be empty");
		const seq = await this.allocateSeq();
		const id = this.randomId();
		const record = { schema: "reader/fetch", id, url, kind };
		const serialized = serializeMsgFile(record);
		if (!serialized.ok) {
			throw new Error(`fetch job for ${url}: ${serialized.reason}`);
		}
		const name = `${seq}.msg`;
		// Write through a dotfile rename so the gateway never sees a
		// half-written job file.
		const tmp = `${this.outDir}/.${name}.tmp`;
		await this.fs.writeFile(tmp, ENCODER.encode(serialized.value));
		await this.fs.rename(tmp, `${this.outDir}/${name}`);
		return { seq, id, url, kind };
	}

	/**
	 * Canonical hashes of the URLs already pending in the out route. Job
	 * files store the raw tapped URL; both sides hash the canonicalized form,
	 * so variants with tracking parameters still dedup.
	 * @returns {Promise<Set<string>>}
	 */
	async pendingHashes() {
		const names = (await this.fs.readdir(this.outDir)).filter((name) =>
			name.endsWith(".msg"),
		);
		/** @type {Set<string>} */
		const hashes = new Set();
		for (const name of names) {
			try {
				const bytes = await this.fs.readFile(`${this.outDir}/${name}`);
				const parsed = parseMsgFile(bytes, name);
				if (!parsed.ok) continue;
				const url = this.scalar(parsed.value.body.url);
				if (!url) continue;
				hashes.add(canonicalUrlHash(url).urlHash);
			} catch {
				// An unreadable pending job must not break the scan.
			}
		}
		return hashes;
	}

	/**
	 * Queues a fetch job when the URL is neither cached nor already pending.
	 * The decision is the click-time contract of proposal §3.4: cache hits
	 * open normally, pending URLs do not duplicate, misses enqueue.
	 * @param {string} url raw tapped URL
	 * @returns {Promise<"cached"|"pending"|"queued">}
	 */
	async queueOnMiss(url) {
		const { urlHash } = canonicalUrlHash(url);
		if ((await this.cache.lookup(urlHash)) !== null) return "cached";
		if ((await this.pendingHashes()).has(urlHash)) return "pending";
		await this.enqueueFetch(url);
		return "queued";
	}

	/**
	 * Reads and advances the route sequence counter. The counter lives in a
	 * dotfile (`.seq`), matching the gateway's Publish convention: dotfiles
	 * are private state, never spool traffic.
	 * @returns {Promise<string>} eight-digit zero-padded sequence
	 */
	async allocateSeq() {
		const pending = (await this.fs.readdir(this.outDir)).filter((name) =>
			name.endsWith(".msg"),
		);
		if (pending.length >= MSG_MAX_PENDING) {
			throw new Error(
				`spool route is full: ${pending.length} pending jobs, limit ${MSG_MAX_PENDING}`,
			);
		}
		let next = 1;
		try {
			const raw = DECODER.decode(await this.fs.readFile(`${this.outDir}/.seq`));
			const parsed = Number.parseInt(raw.trim(), 10);
			// Same counter semantics as the gateway's Publish: .seq holds the
			// last used sequence, and the counter wraps above 99999999.
			next =
				Number.isSafeInteger(parsed) && parsed >= 0 && parsed < 99999999
					? parsed + 1
					: 1;
		} catch (error) {
			if (!isEnoent(error)) throw error;
		}
		// Defensive: never reuse a name that is still pending.
		while (pending.includes(`${padSeq(next)}.msg`)) next++;
		const seq = padSeq(next);
		await this.fs.writeFile(`${this.outDir}/.seq`, ENCODER.encode(`${seq}\n`));
		return seq;
	}

	/**
	 * Drains inbound completion records. Processed files are removed;
	 * malformed records stay on disk and count as skipped.
	 * @returns {Promise<{processed: FetchCompletion[], skipped: number}>}
	 */
	async drainCompletions() {
		const names = (await this.fs.readdir(this.inDir))
			.filter((name) => name.endsWith(".msg"))
			.sort();
		/** @type {FetchCompletion[]} */
		const processed = [];
		let skipped = 0;
		for (const name of names) {
			const path = `${this.inDir}/${name}`;
			const bytes = await this.fs.readFile(path);
			const parsed = parseMsgFile(bytes, name);
			if (!parsed.ok || parsed.value.headers.schema !== "reader/fetch-status") {
				skipped++;
				continue;
			}
			const body = parsed.value.body;
			const completion = this.completionFrom(body);
			if (completion === null) {
				skipped++;
				continue;
			}
			// DONE means the pool holds the document; REVERIFY means the stored
			// object stands unchanged. Both leave the URL cached for lookups.
			if (completion.state === "DONE" || completion.state === "REVERIFY") {
				await this.cache.upsert(completion.urlHash, completion.url);
			}
			await this.fs.unlink(path);
			processed.push(completion);
		}
		return { processed, skipped };
	}

	/**
	 * Validates a completion body into a record.
	 * @param {Record<string, string | string[] | string[][]>} body
	 * @returns {FetchCompletion|null}
	 */
	completionFrom(body) {
		const seq = this.scalar(body.seq);
		const urlHash = this.scalar(body.url_hash);
		const url = this.scalar(body.url);
		const state = this.scalar(body.state);
		if (!seq || !urlHash || !url || !state) return null;
		if (!SEQ_RE.test(seq) || !/^[0-9a-f]{16}$/.test(urlHash)) return null;
		return {
			seq,
			urlHash,
			url,
			state,
			rev: this.scalar(body.rev),
			reason: this.scalar(body.reason),
		};
	}

	/**
	 * @param {string | string[] | string[][] | undefined} value
	 * @returns {string}
	 */
	scalar(value) {
		return typeof value === "string" ? value : "";
	}
}
