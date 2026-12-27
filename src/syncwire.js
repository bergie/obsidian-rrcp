/**
 * The plugin's RRCP wire role (SPEC.md §4.1, §5, §6).
 * SPDX-License-Identifier: EUPL-1.2
 *
 * The plugin is a self-contained RRCP node: its peer is an rrcpd transport
 * daemon (or a Volvelle system) on the gateway side. This module wires the
 * pieces the daemon loop uses — the spool, the owned route shares with
 * self-minted Dacar caps, the dispatcher, and the RNS transport — and
 * exposes the daemon loop steps (announce, dial, sync cycle, drain) as
 * methods the plugin runs on its intervals.
 *
 * Ownership model: the device owns its fetch-route shares, so it mints
 * caps with its own identity + a generated namespace salt; the gateway
 * operator provisions rrcpd with the device's owner hash, the salt, and
 * the minted grant tokens. Delivery areas (gateway-owned) join the wire
 * once provisioned caps exist (proposal §3.3).
 */
import { Envelope } from "@reticulum/rrcp";
import {
	buildHandlers,
	Dispatcher,
	MissingCapError,
	RELATION_WRITE,
	ShareAuthority,
	ShareMount,
	SharePolicy,
	Transport,
} from "./rrcp-wire.js";

/** Envelope TTL for sync jobs: one week (rrcpd convention). */
const DEFAULT_TTL = 604800;

const ENCODER = new TextEncoder();

/**
 * Converts hex to bytes.
 * @param {string} hex
 * @returns {Uint8Array}
 */
function hexToBytes(hex) {
	const bytes = new Uint8Array(hex.length / 2);
	for (let i = 0; i < bytes.length; i++) {
		bytes[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
	}
	return bytes;
}

/**
 * @typedef {Object} WireShare
 * @property {string} share share name
 * @property {import('./rrcp-sync.js').SyncEngineInstance} engine
 */

/**
 * @typedef {Object} SyncWireOptions
 * @property {import('@reticulum/rrcp').Spool} spool the envelope spool
 * @property {unknown} rns the booted Reticulum engine
 * @property {import('@reticulum/core').Identity} identity this node's identity
 * @property {WireShare[]} shares this node's owned shares (fetch routes)
 * @property {{share: string, engine: import('./rrcp-sync.js').SyncEngineInstance, authority: {mint(relation: string, granteeHash?: Uint8Array): Promise<string>}}[]} [provisioned] remote-owned shares joined with provisioned tokens
 * @property {{ownerHash: Uint8Array, publicKey: Uint8Array}|null} [extraAnchor] the gateway owner anchor when provisioned
 * @property {import('./rrcp-sync.js').ContentStoreInstance|null} [contentStore] the content-sync receiver (§4.1)
 * @property {string} peerHash 32-hex transport destination hash of the peer
 * @property {string} saltHex 64-hex namespace salt for cap minting
 * @property {boolean} [stamps] announce stamps (default true)
 */

export class SyncWire {
	/**
	 * Boots the wire: authorities, handlers, dispatcher, transport. Async
	 * because destination creation is asynchronous.
	 * @param {SyncWireOptions} options
	 * @returns {Promise<SyncWire>}
	 */
	static async create(options) {
		const {
			spool,
			rns,
			identity,
			shares,
			provisioned = [],
			peerHash,
			saltHex,
			extraAnchor = null,
			contentStore = null,
			stamps = true,
		} = options;
		const salt = hexToBytes(saltHex);
		/** @type {{share: string, engine: import('./rrcp-sync.js').SyncEngineInstance, authority: {mint(relation: string, granteeHash?: Uint8Array): Promise<string>}}[]} */
		const mounted = [];
		/** @type {Record<string, {engine: unknown, authority: unknown}>} */
		const mounts = {};
		for (const { share, engine } of shares) {
			const authority = new ShareAuthority(share, identity, salt);
			mounts[share] = new ShareMount(engine, authority);
			mounted.push({ share, engine, authority });
		}
		for (const entry of provisioned) {
			mounts[entry.share] = new ShareMount(entry.engine, entry.authority);
			mounted.push(entry);
		}
		// Inbound jobs verify against the trust anchors: this device first,
		// and the gateway owner when provisioned (rrcp §9.4 provisioning
		// pair — one namespace salt across the trust domain).
		const anchors = [identity.identityHash];
		const keys = [identity.publicKey];
		if (extraAnchor) {
			anchors.push(extraAnchor.ownerHash);
			keys.push(extraAnchor.publicKey);
		}
		const policy = new SharePolicy(anchors, salt, keys);
		const handlers = buildHandlers(mounts, spool, identity.identityHash, {
			policy,
			identity,
			contentStore,
		});
		const dispatcher = new Dispatcher(spool, policy, handlers);
		const transport = await Transport.create({
			identity,
			spool,
			dispatcher,
			rns,
			stamps,
		});
		const wire = new SyncWire(spool, identity, transport, mounted, peerHash);
		return wire;
	}

	/**
	 * @param {import('@reticulum/rrcp').Spool} spool
	 * @param {import('@reticulum/core').Identity} identity
	 * @param {import('./rrcp-wire.js').TransportInstance} transport
	 * @param {{share: string, engine: import('./rrcp-sync.js').SyncEngineInstance, authority: {mint(relation: string, granteeHash?: Uint8Array): Promise<string>}}[]} mounted
	 * @param {string} peerHash
	 */
	constructor(spool, identity, transport, mounted, peerHash) {
		this.spool = spool;
		this.identity = identity;
		this.transport = transport;
		this.mounted = mounted;
		this.peerHash = peerHash;
	}

	/** @returns {string} this node's 32-hex transport destination hash */
	get destinationHash() {
		return toHexBytes(this.transport.destinationHash);
	}

	/** @returns {Promise<void>} */
	async announce() {
		await this.transport.announce();
	}

	/**
	 * Dials the configured peer when no link exists and the retry window
	 * has passed. One dial per call; failures are transient.
	 * @returns {Promise<void>}
	 */
	async ensureLink() {
		if (!this.peerHash) return;
		if (this.transport.hasLinkTo(this.peerHash)) return;
		if (this.transport.recentlyDialled(this.peerHash)) return;
		try {
			await this.transport.connect(this.peerHash);
		} catch (error) {
			// A peer that has not announced yet (or a down path) is transient;
			// the dial window inside the transport prevents retry spam.
			console.warn("[obsidian-rrcp] peer dial failed", error);
		}
	}

	/**
	 * One sync pass over every mounted share: scan, push changed entries as
	 * a delta job, and enqueue a replay-safe manifest (rrcpd loop body).
	 * Read-only mounts (no write token) skip their pushes on MissingCapError.
	 * @returns {Promise<void>}
	 */
	async syncCycle() {
		if (!this.peerHash) return;
		for (const mount of this.mounted) {
			try {
				const result = await mount.engine.scan();
				if (result.changed.length > 0) {
					const payload = await mount.engine.buildPushDelta(result.changed);
					if (payload.length > 0) {
						await enqueueDelta(
							this.spool,
							mount.authority,
							this.identity.identityHash,
							this.peerHash,
							mount.share,
							payload,
						);
					}
				}
				await this.spool.enqueue(
					await manifestEnvelope(
						mount.engine,
						mount.authority,
						this.identity.identityHash,
						this.peerHash,
					),
				);
			} catch (error) {
				if (!(error instanceof MissingCapError)) throw error;
			}
		}
	}

	/**
	 * Drains the tx queue over every active link and retries custody jobs
	 * past their retransmit timeout (§4.1, §4.2).
	 * @returns {Promise<void>}
	 */
	async pump() {
		for (const link of this.transport.links) {
			await this.transport.drain(link);
		}
		await this.transport.retryCustody();
	}
}

/**
 * Builds one proactive sync-manifest job, bumping the share seq so §5
 * replay dedup never swallows repeated manifests (rrcpd convention).
 * @param {import('./rrcp-sync.js').SyncEngineInstance} engine
 * @param {import('./rrcp-wire.js').ShareAuthorityInstance} authority
 * @param {Uint8Array} identityHash
 * @param {string} peerHash
 * @returns {Promise<Envelope>}
 */
export async function manifestEnvelope(
	engine,
	authority,
	identityHash,
	peerHash,
) {
	const baseSeq = engine.index.seq;
	engine.index.bumpSeq();
	await engine.persist();
	return new Envelope(
		{
			v: "1",
			id: crypto.randomUUID().replaceAll("-", "").slice(0, 8),
			grade: "A",
			src: toHexBytes(identityHash),
			dst: peerHash,
			created: String(Math.trunc(Date.now() / 1000)),
			ttl: String(DEFAULT_TTL),
			cmd: "sync-manifest",
			args: `share=${engine.index.share} base_seq=${baseSeq} new_seq=${engine.index.seq}`,
			cap: await authority.mint(RELATION_WRITE, identityHash),
		},
		engine.manifestPayload(),
	);
}

/**
 * Enqueues one sync-delta job carrying a delta batch payload.
 * @param {import('@reticulum/rrcp').Spool} spool
 * @param {import('./rrcp-wire.js').ShareAuthorityInstance} authority
 * @param {Uint8Array} identityHash
 * @param {string} peerHash
 * @param {string} share
 * @param {Uint8Array} payload
 * @returns {Promise<Envelope>}
 */
export async function enqueueDelta(
	spool,
	authority,
	identityHash,
	peerHash,
	share,
	payload,
) {
	const envelope = new Envelope(
		{
			v: "1",
			id: crypto.randomUUID().replaceAll("-", "").slice(0, 8),
			grade: "G",
			src: toHexBytes(identityHash),
			dst: peerHash,
			created: String(Math.trunc(Date.now() / 1000)),
			ttl: String(DEFAULT_TTL),
			cmd: "sync-delta",
			args: `share=${share}`,
			cap: await authority.mint(RELATION_WRITE, identityHash),
		},
		payload,
	);
	await spool.enqueue(envelope);
	return envelope;
}

/**
 * Bytes to lowercase hex (local twin of @reticulum/core toHex).
 * @param {Uint8Array} bytes
 * @returns {string}
 */
function toHexBytes(bytes) {
	return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

/** Re-exported for tests: the encoder used for spool writes. */
export { ENCODER };
