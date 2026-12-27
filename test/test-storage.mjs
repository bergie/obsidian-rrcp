// Smoketest: the RNS storage adapter keeps Reticulum state round-trip safe
// inside the plugin document, without touching unrelated document keys.
import assert from "node:assert/strict";
import { RnsStorageAdapter } from "../src/storage.js";

const store = { data: {} };
const persistor = {
	async loadData() {
		return store.data;
	},
	async saveData(doc) {
		store.data = doc;
	},
};

const adapter = new RnsStorageAdapter(persistor);

// Identity key round-trip.
assert.equal(await adapter.loadKey(), null, "no key yet");
const key = new Uint8Array(64).map((_, i) => i);
await adapter.saveKey(key);
assert.deepEqual(await adapter.loadKey(), key);

// Namespaced KV contract.
const ns = "identities";
assert.deepEqual(await adapter.keys(ns), []);
await adapter.set(ns, "abcd", new Uint8Array([1, 2, 3]));
assert.deepEqual(await adapter.get(ns, "abcd"), new Uint8Array([1, 2, 3]));
assert.equal(await adapter.get(ns, "missing"), null);
await adapter.delete(ns, "abcd");
assert.equal(await adapter.get(ns, "abcd"), null);
await adapter.set(ns, "k2", new Uint8Array([9]));
assert.deepEqual(await adapter.keys(ns), ["k2"]);
assert.deepEqual(await adapter.keys("empty-ns"), []);

// Owned ratchet ring per destination.
const destHash = "ab".repeat(16);
assert.equal(await adapter.loadOwnedRatchets(destHash), null);
await adapter.saveOwnedRatchets(destHash, new Uint8Array([4, 5, 6]));
assert.deepEqual(
	await adapter.loadOwnedRatchets(destHash),
	new Uint8Array([4, 5, 6]),
);

// RNS state lives beside settings keys without clobbering them.
await adapter.update((doc) => {
	doc.serverUrl = "wss://cloud.lille-oe.de";
});
await adapter.saveKey(new Uint8Array(64).fill(1));
assert.equal(store.data.serverUrl, "wss://cloud.lille-oe.de");
assert.deepEqual(await adapter.get(ns, "k2"), new Uint8Array([9]));

// Corrupt records surface loudly instead of silently decoding to zeros.
store.data.rns.key = "zz";
await assert.rejects(() => adapter.loadKey(), /corrupt hex/);

console.log("test-storage: ok");
