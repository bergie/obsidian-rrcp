// Smoketest: the provisioning bundle carries the device trust root and
// minted grants; every token verifies against the device-owned policy for
// the grantee, and the bundle parses back exactly.
import assert from "node:assert/strict";
import { Identity, MemoryStorageAdapter } from "@reticulum/core";
import { buildGatewayBundle, parseProvisioning } from "../src/provision.js";
import {
	RELATION_READ,
	RELATION_WRITE,
	SharePolicy,
	shareObject,
} from "../src/rrcp-wire.js";

const owner = await Identity.loadOrGenerate(new MemoryStorageAdapter());
const gateway = await Identity.generate();
const salt = "ab".repeat(32);
const peerHash = gateway.identityHash;
const peerHex = Array.from(peerHash, (b) =>
	b.toString(16).padStart(2, "0"),
).join("");

// Build the bundle and parse it back.
const text = await buildGatewayBundle({
	identity: owner,
	saltHex: salt,
	peerHash: peerHex,
});
const bundle = parseProvisioning(text);
assert.equal(bundle.peer, peerHex);
assert.equal(
	bundle.owner,
	Array.from(owner.identityHash, (b) => b.toString(16).padStart(2, "0")).join(
		"",
	),
);
assert.equal(bundle.salt, salt);
assert.equal(
	bundle.publicKey,
	Array.from(owner.publicKey, (b) => b.toString(16).padStart(2, "0")).join(""),
);
assert.deepEqual(Object.keys(bundle.shares).sort(), ["fetch-in", "fetch-out"]);
for (const share of ["fetch-out", "fetch-in"]) {
	assert.ok(bundle.shares[share].read.length > 0, `${share} read token`);
	assert.ok(bundle.shares[share].write.length > 0, `${share} write token`);
}

// Every minted grant verifies under the device policy for the grantee.
const policy = new SharePolicy(
	owner.identityHash,
	new Uint8Array(32).fill(0xab),
	owner.publicKey,
);
for (const share of ["fetch-out", "fetch-in"]) {
	await policy.authorizeObject(
		shareObject(share),
		RELATION_WRITE,
		bundle.shares[share].write,
		peerHash,
	);
	await policy.authorizeObject(
		shareObject(share),
		RELATION_READ,
		bundle.shares[share].read,
		peerHash,
	);
}

// The grants do not authorize a stranger or an ungranted share.
const stranger = await Identity.generate();
await assert.rejects(() =>
	policy.authorizeObject(
		shareObject("fetch-out"),
		RELATION_WRITE,
		bundle.shares["fetch-out"].write,
		stranger.identityHash,
	),
);
await assert.rejects(() =>
	policy.authorizeObject(
		shareObject("gateway-books"),
		RELATION_WRITE,
		bundle.shares["fetch-out"].write,
		peerHash,
	),
);

// Malformed bundles throw, never parse to junk.
assert.throws(
	() => parseProvisioning("hello world\n"),
	/malformed provisioning line/,
);
assert.throws(
	() => parseProvisioning(`salt=${"ab".repeat(32)}\n`),
	/missing peer or salt/,
);
assert.throws(
	() => parseProvisioning("peer=ab\nsalt=ab\n"),
	/malformed peer hash/,
);
assert.throws(
	() => parseProvisioning("unknownkey=1\n"),
	/unknown provisioning key/,
);

console.log("test-provision: ok");
