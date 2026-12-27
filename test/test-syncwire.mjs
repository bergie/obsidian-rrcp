// Smoketest: the sync wire's pure building blocks — salt coercion and
// generation, the Dacar mint/verify round-trip over real crypto, the
// manifest and delta envelope shapes (rrcpd conventions), and a live
// Transport boot on the memory storage adapter.
import assert from "node:assert/strict";
import { Identity, MemoryStorageAdapter, Reticulum } from "@reticulum/core";
import { VaultFs } from "../src/fs.js";
import { SyncIndex } from "../src/rrcp-sync.js";
import {
	RELATION_WRITE,
	ShareAuthority,
	SharePolicy,
	shareObject,
} from "../src/rrcp-wire.js";
import {
	coercePeerHash,
	coerceSalt,
	generateSaltHex,
} from "../src/settings.js";
import { enqueueDelta, manifestEnvelope, SyncWire } from "../src/syncwire.js";
import { RrcpWorkspace } from "../src/workspace.js";
import { MockAdapter } from "./helpers/mock-adapter.mjs";

// Salt coercion and generation.
const salt = generateSaltHex();
assert.match(salt, /^[0-9a-f]{64}$/);
assert.equal(coerceSalt(salt), salt);
assert.equal(coerceSalt("xyz"), "");
assert.equal(coerceSalt(salt.slice(0, 63)), "");
const peerHash = "ab".repeat(16);
assert.equal(coercePeerHash(peerHash), peerHash);
assert.equal(coercePeerHash("ab".repeat(15)), "");

// Identities: this node owns the share; a peer receives grants.
const memory = new MemoryStorageAdapter();
const owner = await Identity.loadOrGenerate(memory);
const peer = await Identity.generate();
const authority = new ShareAuthority(
	"fetch-out",
	owner,
	new Uint8Array(32).fill(7),
);

// Mint → verify round-trip over the receiver-side policy.
const token = await authority.mint(RELATION_WRITE, peer.identityHash);
const policy = new SharePolicy(
	owner.identityHash,
	new Uint8Array(32).fill(7),
	owner.publicKey,
);
await policy.authorizeObject(
	shareObject("fetch-out"),
	RELATION_WRITE,
	token,
	peer.identityHash,
);
await assert.rejects(() =>
	policy.authorizeObject(
		shareObject("fetch-out"),
		"read",
		token,
		peer.identityHash,
	),
);
const stranger = await Identity.generate();
await assert.rejects(() =>
	policy.authorizeObject(
		shareObject("fetch-out"),
		RELATION_WRITE,
		token,
		stranger.identityHash,
	),
);

// Manifest and delta envelopes follow the rrcpd conventions.
const adapter = new MockAdapter();
const fs = new VaultFs(adapter, "RRCP");
await new RrcpWorkspace(fs).init();
const index = new SyncIndex("fetch-out", "spool/out/fetch", "abc123");
const engine = {
	index,
	scan: async () => ({ changed: [] }),
	persist: async () => {},
	manifestPayload: () => new TextEncoder().encode("path\n"),
};
const fakeAuthority = { mint: async () => "cap-token" };
const manifest = await manifestEnvelope(
	engine,
	fakeAuthority,
	owner.identityHash,
	peerHash,
);
assert.equal(manifest.fields.cmd, "sync-manifest");
assert.equal(manifest.fields.grade, "A");
assert.equal(manifest.fields.dst, peerHash);
assert.match(manifest.fields.args, /^share=fetch-out base_seq=0 new_seq=1$/);
assert.equal(index.seq, 1, "share seq bumped");
assert.deepEqual(new TextDecoder().decode(manifest.payload), "path\n");

const spool = (await import("@reticulum/rrcp")).Spool;
const spool2 = new spool("rrcp-spool", fs);
const delta = await enqueueDelta(
	spool2,
	fakeAuthority,
	owner.identityHash,
	peerHash,
	"fetch-out",
	new TextEncoder().encode("delta-payload"),
);
assert.equal(delta.fields.cmd, "sync-delta");
assert.equal(delta.fields.grade, "G");
assert.equal(delta.fields.args, "share=fetch-out");
assert.equal((await spool2.jobs("tx")).length, 1, "delta queued");

// A live Transport boot: destination hash, no links, wire methods no-op.
const rns = new Reticulum({ storageAdapter: new MemoryStorageAdapter() });
const wire = await SyncWire.create({
	spool: spool2,
	rns,
	identity: owner,
	shares: [{ share: "fetch-out", engine }],
	peerHash,
	saltHex: salt,
	stamps: false,
});
assert.match(wire.destinationHash, /^[0-9a-f]{32}$/);
assert.equal(wire.transport.hasLinkTo(peerHash), false);
await wire.ensureLink();
await wire.pump();
await rns.stop();

console.log("test-syncwire: ok");
