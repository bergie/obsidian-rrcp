/**
 * Vault filesystem adapter for RRCP.
 * SPDX-License-Identifier: EUPL-1.2
 *
 * Implements the async FS contract of @reticulum/rrcp (the `FS` typedef in
 * src/fs/node.js) over the Obsidian vault data adapter, so the RRCP spool
 * and sync engine run against the vault (proposal §3.2). Every path is
 * interpreted relative to the working root and rejected unless it stays
 * inside that root. `rename` maps to the adapter rename, which is atomic on
 * real filesystems; `stat` follows node semantics and throws ENOENT when a
 * path is missing.
 *
 * @typedef {import('obsidian').DataAdapter} DataAdapter
 */

const BACKSLASH = /\\/;

/**
 * Type guard for node-style ENOENT errors, which VaultFs produces for every
 * missing-path probe (stat, readFile, unlink).
 * @param {unknown} error
 * @returns {boolean}
 */
export function isEnoent(error) {
	return (
		typeof error === "object" &&
		error !== null &&
		/** @type {{code?: unknown}} */ (error).code === "ENOENT"
	);
}

/**
 * Validates a relative path and returns its clean segments. Dot segments,
 * empty segments, absolute paths, and backslashes are rejected, so no
 * resolved path can escape the working root.
 * @param {string} raw
 * @returns {string[]}
 */
function segments(raw) {
	if (typeof raw !== "string" || raw.length === 0) {
		throw new Error(`invalid path: ${JSON.stringify(raw)}`);
	}
	if (BACKSLASH.test(raw) || raw.startsWith("/")) {
		throw new Error(`invalid path: ${JSON.stringify(raw)}`);
	}
	const parts = raw.split("/");
	for (const part of parts) {
		if (part.length === 0 || part === "." || part === "..") {
			throw new Error(`invalid path: ${JSON.stringify(raw)}`);
		}
	}
	return parts;
}

/**
 * Copies a Uint8Array view into an exact ArrayBuffer for the Obsidian
 * adapter's binary methods.
 * @param {Uint8Array} data
 * @returns {ArrayBuffer}
 */
function toBuffer(data) {
	if (!(data instanceof Uint8Array)) {
		throw new Error("binary data must be a Uint8Array");
	}
	const copy = new ArrayBuffer(data.byteLength);
	new Uint8Array(copy).set(data);
	return copy;
}

/**
 * Builds the node-style ENOENT error for a missing path.
 * @param {string} path
 * @returns {Error & {code: string}}
 */
function enoent(path) {
	return Object.assign(
		new Error(`ENOENT: no such file or directory: ${path}`),
		{
			code: "ENOENT",
		},
	);
}

export class VaultFs {
	/**
	 * @param {DataAdapter} adapter the Obsidian vault data adapter
	 * @param {string} root working-root folder inside the vault
	 */
	constructor(adapter, root) {
		this.adapter = adapter;
		this.root = segments(root).join("/");
	}

	/**
	 * Resolves an adapter-relative path to its vault path.
	 * @param {string} path
	 * @returns {string}
	 */
	resolve(path) {
		return [this.root, ...segments(path)].join("/");
	}

	/**
	 * @param {string} path
	 * @param {{recursive?: boolean}} [options]
	 * @returns {Promise<void>}
	 */
	async mkdir(path, options) {
		const parts = segments(path);
		if (!options?.recursive) {
			await this.adapter.mkdir(this.resolve(path));
			return;
		}
		// Walk from the working root down, so a fresh vault gets the root too.
		// Concurrent callers (the spool constructor fires its directories in
		// parallel) race on the prefixes, so a lost create is re-checked instead
		// of failing: mkdir -p never fails on an existing directory.
		const all = [this.root, ...parts];
		for (let i = 1; i <= all.length; i++) {
			const prefix = all.slice(0, i).join("/");
			if (await this.adapter.exists(prefix)) continue;
			try {
				await this.adapter.mkdir(prefix);
			} catch (error) {
				if (!(await this.adapter.exists(prefix))) {
					throw error;
				}
			}
		}
	}

	/**
	 * Lists direct children as plain names, files and folders together.
	 * @param {string} path
	 * @returns {Promise<string[]>}
	 */
	async readdir(path) {
		const listed = await this.adapter.list(this.resolve(path));
		const names = [
			...listed.files.map((full) => full.split("/").pop() ?? ""),
			...listed.folders.map((full) => full.split("/").pop() ?? ""),
		].filter((name) => name.length > 0);
		return names.sort();
	}

	/** @param {string} path @returns {Promise<Uint8Array>} */
	async readFile(path) {
		try {
			return new Uint8Array(await this.adapter.readBinary(this.resolve(path)));
		} catch (error) {
			// Normalize the adapter's failure into node semantics: a missing
			// file is always an ENOENT-coded error, whatever the adapter threw.
			if (await this.existsPath(path)) throw error;
			throw enoent(path);
		}
	}

	/** @param {string} path @param {Uint8Array} data @returns {Promise<void>} */
	async writeFile(path, data) {
		await this.adapter.writeBinary(this.resolve(path), toBuffer(data));
	}

	/** @param {string} path @param {Uint8Array} data @returns {Promise<void>} */
	async appendFile(path, data) {
		await this.adapter.appendBinary(this.resolve(path), toBuffer(data));
	}

	/**
	 * Follows node semantics: throws ENOENT when the path is missing, which
	 * is how the RRCP code probes existence.
	 * @param {string} path
	 * @returns {Promise<{isDirectory(): boolean, size: number, mtimeMs: number}>}
	 */
	async stat(path) {
		const info = await this.adapter.stat(this.resolve(path));
		if (info === null) {
			throw enoent(path);
		}
		return {
			isDirectory: () => info.type === "folder",
			size: info.size,
			mtimeMs: info.mtime,
		};
	}

	/**
	 * Removes a file. Folders are rejected, matching node unlink semantics.
	 * @param {string} path
	 * @returns {Promise<void>}
	 */
	async unlink(path) {
		const info = await this.adapter.stat(this.resolve(path));
		if (info === null) {
			throw enoent(path);
		}
		if (info.type === "folder") {
			throw Object.assign(
				new Error(`EISDIR: illegal operation on a directory: ${path}`),
				{ code: "EISDIR" },
			);
		}
		await this.adapter.remove(this.resolve(path));
	}

	/**
	 * Probes whether a path exists, through the adapter's stat contract.
	 * @param {string} path
	 * @returns {Promise<boolean>}
	 */
	async existsPath(path) {
		return (await this.adapter.stat(this.resolve(path))) !== null;
	}

	/**
	 * Atomically moves a file within the working root (POSIX rename
	 * semantics through the adapter).
	 * @param {string} from
	 * @param {string} to
	 * @returns {Promise<void>}
	 */
	async rename(from, to) {
		await this.adapter.rename(this.resolve(from), this.resolve(to));
	}
}
