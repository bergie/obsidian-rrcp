// In-memory Obsidian DataAdapter mock for smoketests. Implements the surface
// the VaultFs adapter uses: exists, stat, list, readBinary, writeBinary,
// appendBinary, mkdir, rmdir, remove, rename. Paths are vault-absolute.
import assert from "node:assert/strict";

export class MockAdapter {
	constructor() {
		/** @type {Map<string, {type: "file", data: Uint8Array, mtime: number} | {type: "folder", mtime: number}>} */
		this.entries = new Map();
		this.entries.set("", { type: "folder", mtime: 0 });
		this.clock = 1;
	}

	_assertPath(path) {
		assert.equal(typeof path, "string", "path must be a string");
		assert.ok(!path.includes("\\"), "no backslashes");
	}

	async exists(path) {
		this._assertPath(path);
		return this.entries.has(path);
	}

	async stat(path) {
		this._assertPath(path);
		const entry = this.entries.get(path);
		if (!entry) return null;
		return {
			type: entry.type,
			ctime: entry.mtime,
			mtime: entry.mtime,
			size: entry.type === "file" ? entry.data.length : 0,
		};
	}

	async list(path) {
		this._assertPath(path);
		const folder = this.entries.get(path);
		if (folder?.type !== "folder") {
			throw new Error(`not a folder: ${path}`);
		}
		/** @type {string[]} */
		const files = [];
		/** @type {string[]} */
		const folders = [];
		const prefix = path === "" ? "" : `${path}/`;
		for (const name of this.entries.keys()) {
			if (!name.startsWith(prefix) || name === path) continue;
			const rest = name.slice(prefix.length);
			if (rest.includes("/")) continue;
			if (this.entries.get(name)?.type === "file") files.push(name);
			else folders.push(name);
		}
		return { files, folders };
	}

	async readBinary(path) {
		this._assertPath(path);
		const entry = this.entries.get(path);
		if (entry?.type !== "file") throw new Error(`ENOENT: ${path}`);
		return entry.data.slice().buffer;
	}

	async writeBinary(path, data) {
		this._assertPath(path);
		const parent = path.split("/").slice(0, -1).join("/");
		if (parent !== "" && !this.entries.has(parent)) {
			throw new Error(`ENOENT parent missing: ${parent}`);
		}
		this.entries.set(path, {
			type: "file",
			data: new Uint8Array(data.slice(0)),
			mtime: this.clock++,
		});
	}

	async appendBinary(path, data) {
		this._assertPath(path);
		const existing = this.entries.get(path);
		const addition = new Uint8Array(data.slice(0));
		if (existing?.type !== "file") {
			await this.writeBinary(path, addition);
			return;
		}
		const merged = new Uint8Array(existing.data.length + addition.length);
		merged.set(existing.data, 0);
		merged.set(addition, existing.data.length);
		this.entries.set(path, { type: "file", data: merged, mtime: this.clock++ });
	}

	async mkdir(path) {
		this._assertPath(path);
		if (this.entries.has(path)) {
			throw new Error(`folder already exists: ${path}`);
		}
		const parent = path.split("/").slice(0, -1).join("/");
		if (parent !== "" && !this.entries.has(parent)) {
			throw new Error(`ENOENT parent missing: ${parent}`);
		}
		this.entries.set(path, { type: "folder", mtime: this.clock++ });
	}

	async rmdir(path, recursive) {
		this._assertPath(path);
		const entry = this.entries.get(path);
		if (entry?.type !== "folder") throw new Error(`ENOENT: ${path}`);
		for (const name of [...this.entries.keys()]) {
			if (name === path || name.startsWith(`${path}/`)) {
				if (!recursive && name !== path) {
					throw new Error(`folder not empty: ${path}`);
				}
				this.entries.delete(name);
			}
		}
	}

	async remove(path) {
		this._assertPath(path);
		const entry = this.entries.get(path);
		if (entry?.type !== "file") throw new Error(`ENOENT: ${path}`);
		this.entries.delete(path);
	}

	async rename(from, to) {
		this._assertPath(from);
		this._assertPath(to);
		const entry = this.entries.get(from);
		if (!entry) throw new Error(`ENOENT: ${from}`);
		this.entries.delete(from);
		this.entries.set(to, entry);
	}
}
