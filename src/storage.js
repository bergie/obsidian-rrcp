/**
 * RNS storage adapter backed by the plugin data document.
 * SPDX-License-Identifier: EUPL-1.2
 *
 * Implements the async key/value StorageAdapter contract of @reticulum/core
 * (src/storage/storage.js) on top of a single JSON document that the host
 * plugin persists. The core layer treats stored values as opaque bytes and
 * owns their msgpack serialization. All writes run through one serialized
 * read-modify-write chain, so concurrent callers cannot lose updates.
 *
 * @typedef {object} JsonPersistor
 * @property {() => Promise<any>} loadData Reads the whole document, or null.
 * @property {(doc: any) => Promise<void>} saveData Writes the whole document.
 */

/** @param {Uint8Array} bytes @returns {string} */
function toHex(bytes) {
	return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

/** @param {string} hex @returns {Uint8Array} */
function fromHex(hex) {
	if (hex.length % 2 !== 0 || !/^[0-9a-f]*$/.test(hex)) {
		throw new Error("corrupt hex record in plugin storage");
	}
	const bytes = new Uint8Array(hex.length / 2);
	for (let i = 0; i < bytes.length; i++) {
		bytes[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
	}
	return bytes;
}

/**
 * @param {any} doc
 * @returns {{key?: string, ownedRatchets?: Record<string, string>, kv?: Record<string, Record<string, string>>}}
 */
function rnsSection(doc) {
	if (!doc.rns) doc.rns = {};
	return doc.rns;
}

/**
 * @param {any} doc
 * @param {string} ns
 * @returns {Record<string, string>}
 */
function kvSection(doc, ns) {
	const rns = rnsSection(doc);
	if (!rns.kv) rns.kv = {};
	if (!rns.kv[ns]) rns.kv[ns] = {};
	return rns.kv[ns];
}

export class RnsStorageAdapter {
	/** @param {JsonPersistor} persistor */
	constructor(persistor) {
		this.persistor = persistor;
		/** @type {Promise<void>} */
		this._queue = Promise.resolve();
	}

	/**
	 * Serialized read-modify-write of the whole document. The plugin routes
	 * settings changes through this too, so settings and RNS state share one
	 * write chain.
	 * @template T
	 * @param {(doc: any) => T | Promise<T>} mutate Mutates the document in place.
	 * @returns {Promise<T>}
	 */
	update(mutate) {
		const run = this._queue.then(async () => {
			const doc = (await this.persistor.loadData()) ?? {};
			const result = await mutate(doc);
			await this.persistor.saveData(doc);
			return result;
		});
		this._queue = run.then(
			() => undefined,
			() => undefined,
		);
		return run;
	}

	/**
	 * Loads the local identity private-key blob, or null when absent.
	 * @returns {Promise<Uint8Array|null>}
	 */
	async loadKey() {
		const doc = (await this.persistor.loadData()) ?? {};
		const hex = doc.rns?.key;
		return hex ? fromHex(hex) : null;
	}

	/** @param {Uint8Array} bytes @returns {Promise<void>} */
	async saveKey(bytes) {
		await this.update((doc) => {
			rnsSection(doc).key = toHex(bytes);
		});
	}

	/**
	 * Loads this node's own ratchet private-key ring for a destination.
	 * @param {string} destHashHex
	 * @returns {Promise<Uint8Array|null>}
	 */
	async loadOwnedRatchets(destHashHex) {
		const doc = (await this.persistor.loadData()) ?? {};
		const hex = doc.rns?.ownedRatchets?.[destHashHex];
		return hex ? fromHex(hex) : null;
	}

	/**
	 * Persists this node's own ratchet private-key ring for a destination.
	 * @param {string} destHashHex
	 * @param {Uint8Array} bytes
	 * @returns {Promise<void>}
	 */
	async saveOwnedRatchets(destHashHex, bytes) {
		await this.update((doc) => {
			const rns = rnsSection(doc);
			if (!rns.ownedRatchets) rns.ownedRatchets = {};
			rns.ownedRatchets[destHashHex] = toHex(bytes);
		});
	}

	/**
	 * Reads one record from a namespace, or null when absent.
	 * @param {string} ns
	 * @param {string} key
	 * @returns {Promise<Uint8Array|null>}
	 */
	async get(ns, key) {
		const doc = (await this.persistor.loadData()) ?? {};
		const record = doc.rns?.kv?.[ns]?.[key];
		return record ? fromHex(record) : null;
	}

	/**
	 * Writes one record to a namespace.
	 * @param {string} ns
	 * @param {string} key
	 * @param {Uint8Array} value
	 * @returns {Promise<void>}
	 */
	async set(ns, key, value) {
		await this.update((doc) => {
			kvSection(doc, ns)[key] = toHex(value);
		});
	}

	/**
	 * Removes one record from a namespace. No-op when absent.
	 * @param {string} ns
	 * @param {string} key
	 * @returns {Promise<void>}
	 */
	async delete(ns, key) {
		await this.update((doc) => {
			delete kvSection(doc, ns)[key];
		});
	}

	/**
	 * Lists the record keys present in a namespace.
	 * @param {string} ns
	 * @returns {Promise<string[]>}
	 */
	async keys(ns) {
		const doc = (await this.persistor.loadData()) ?? {};
		return Object.keys(doc.rns?.kv?.[ns] ?? {});
	}
}
