// Smoketest: the RNS storage adapter provisions a real @reticulum/core
// identity and reloads the same one across a simulated restart. This runs
// the actual loadOrGenerate path the plugin uses, through the same
// persisted-document contract as data.json.
import assert from "node:assert/strict";
import { Identity, toHex } from "@reticulum/core";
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

const first = await Identity.loadOrGenerate(new RnsStorageAdapter(persistor));
assert.ok(first.publicKey instanceof Uint8Array, "public key is bytes");
assert.equal(toHex(first.identityHash).length, 32, "node hash is 32 hex");
assert.equal(toHex(first.publicKey).length, 128, "public key is 128 hex");
assert.ok((await persistor.loadData())?.rns?.key, "private key persisted");

// A restart over the same document must load the same identity, not
// generate a new one — the node hash is the target of Dacar grants.
const second = await Identity.loadOrGenerate(new RnsStorageAdapter(persistor));
assert.equal(
	toHex(second.identityHash),
	toHex(first.identityHash),
	"identity survives a restart",
);

console.log("test-identity: ok");
