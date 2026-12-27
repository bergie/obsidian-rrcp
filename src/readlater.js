/**
 * Read-later materializer (proposal §3.4).
 * SPDX-License-Identifier: EUPL-1.2
 *
 * Turns article pool objects delivered by content-sync into Obsidian notes
 * under `read-later/new/`: one note per url hash, with frontmatter carrying
 * the source URL (resolved from the URL cache) and the pool revision. The
 * ledger (`state/read-later.tsv`) keeps already-materialized hashes from
 * being re-noted.
 */
import { isEnoent } from "./fs.js";
import { WORKSPACE_PATHS } from "./workspace.js";

const DECODER = new TextDecoder();
const ENCODER = new TextEncoder();
const HASH_RE = /^[0-9a-f]{16}$/;

/** Characters Obsidian note names must not carry. */
const UNSAFE = /[/\\:*?"<>|#^[\]]/g;

/** Control and other invisible categories (lint-safe: no literals). */
const INVISIBLE = /\p{C}/gu;

/**
 * Derives a note file name from the article body's first heading, falling
 * back to the url hash.
 * @param {string} body
 * @param {string} urlHash
 * @returns {string}
 */
function noteName(body, urlHash) {
	const heading = /^#\s+(.+)$/m.exec(body);
	const raw = (heading?.[1] ?? `Article ${urlHash}`)
		.replace(INVISIBLE, " ")
		.replace(UNSAFE, " ")
		.replace(/\s+/g, " ")
		.trim()
		.slice(0, 80)
		.trim();
	return raw.length > 0 ? raw : `Article ${urlHash}`;
}

export class ReadLater {
	/**
	 * @param {import('./fs.js').VaultFs} fs rooted vault filesystem
	 * @param {import('./cache.js').UrlCache} cache URL cache for source lookups
	 */
	constructor(fs, cache) {
		this.fs = fs;
		this.cache = cache;
		this.poolDir = `${WORKSPACE_PATHS.content}/web`;
		this.newDir = WORKSPACE_PATHS.readLaterNew;
		this.ledgerPath = `${WORKSPACE_PATHS.state}/read-later.tsv`;
	}

	/**
	 * Loads the ledger: url hash → note file name.
	 * @returns {Promise<Map<string, string>>}
	 */
	async ledger() {
		/** @type {Map<string, string>} */
		const rows = new Map();
		let text;
		try {
			text = DECODER.decode(await this.fs.readFile(this.ledgerPath));
		} catch (error) {
			if (!isEnoent(error)) throw error;
			return rows;
		}
		for (const line of text.split("\n")) {
			const sep = line.indexOf("\t");
			if (sep <= 0) continue;
			const hash = line.slice(0, sep);
			const name = line.slice(sep + 1);
			if (HASH_RE.test(hash) && name.length > 0) rows.set(hash, name);
		}
		return rows;
	}

	/**
	 * Materializes notes for every pooled article not yet in the ledger.
	 * @returns {Promise<{materialized: string[], skipped: number}>}
	 */
	async materializeAll() {
		/** @type {string[]} */
		const names = await this.fs.readdir(this.poolDir).catch((error) => {
			if (!isEnoent(error)) throw error;
			return [];
		});
		const hashes = names.filter((name) => HASH_RE.test(name));
		const ledger = await this.ledger();
		/** @type {string[]} */
		const materialized = [];
		let skipped = 0;
		for (const urlHash of hashes) {
			if (ledger.has(urlHash)) {
				skipped++;
				continue;
			}
			const note = await this.materialize(urlHash);
			if (note === null) {
				skipped++;
				continue;
			}
			materialized.push(note);
		}
		return { materialized, skipped };
	}

	/**
	 * Materializes one pooled article into a note. Returns the note file
	 * name, or null when the pool object is absent or the body is empty.
	 * @param {string} urlHash
	 * @returns {Promise<string|null>}
	 */
	async materialize(urlHash) {
		if (!HASH_RE.test(urlHash)) return null;
		let body;
		try {
			body = DECODER.decode(
				await this.fs.readFile(`${this.poolDir}/${urlHash}/body.md`),
			);
		} catch (error) {
			if (!isEnoent(error)) throw error;
			return null;
		}
		if (body.trim().length === 0) return null;
		const source = await this.cache.lookup(urlHash);
		const name = await this.writeNote(urlHash, body, source);
		await this.appendLedger(urlHash, name);
		return name;
	}

	/**
	 * Writes one note file, resolving name collisions with numeric suffixes.
	 * @param {string} urlHash
	 * @param {string} body
	 * @param {string|null} source
	 * @returns {Promise<string>} the note file name
	 */
	async writeNote(urlHash, body, source) {
		const base = noteName(body, urlHash);
		const existing = new Set(await this.fs.readdir(this.newDir));
		let name = `${base}.md`;
		let counter = 2;
		while (existing.has(name)) {
			name = `${base} ${counter}.md`;
			counter++;
		}
		const rev = await this.readRev(urlHash);
		/** @type {string[]} */
		const front = ["---"];
		if (source) front.push(`source: ${source}`);
		front.push(`url_hash: ${urlHash}`);
		if (rev !== null) front.push(`rev: ${rev}`);
		front.push("---", "");
		await this.fs.writeFile(
			`${this.newDir}/${name}`,
			ENCODER.encode(`${front.join("\n")}${body}`),
		);
		return name;
	}

	/**
	 * Reads the pool object's revision from its meta ndb, or null.
	 * @param {string} urlHash
	 * @returns {Promise<string|null>}
	 */
	async readRev(urlHash) {
		try {
			const meta = DECODER.decode(
				await this.fs.readFile(`${this.poolDir}/${urlHash}/meta.ndb`),
			);
			const match = /^rev=(\d+)$/m.exec(meta);
			return match ? match[1] : null;
		} catch (error) {
			if (!isEnoent(error)) throw error;
			return null;
		}
	}

	/**
	 * Appends one ledger row (`hash\tname`), keeping the file sorted by hash.
	 * @param {string} urlHash
	 * @param {string} name
	 * @returns {Promise<void>}
	 */
	async appendLedger(urlHash, name) {
		const rows = [];
		try {
			const text = DECODER.decode(await this.fs.readFile(this.ledgerPath));
			for (const line of text.split("\n")) {
				if (line.length > 0) rows.push(`${line}\n`);
			}
		} catch (error) {
			if (!isEnoent(error)) throw error;
		}
		rows.push(`${urlHash}\t${name}\n`);
		rows.sort();
		const tmp = `${WORKSPACE_PATHS.state}/.read-later.tsv.tmp`;
		await this.fs.writeFile(tmp, ENCODER.encode(rows.join("")));
		await this.fs.rename(tmp, this.ledgerPath);
	}
}
