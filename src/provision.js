/**
 * Provisioning bundle for the gateway operator (rrcp SPEC §9.4).
 * SPDX-License-Identifier: EUPL-1.2
 *
 * The device owns its fetch-route shares, so it mints the grants the peer
 * presents: the bundle carries the device's trust root (owner hash, salt,
 * public key) plus read and write tokens on each granted share, minted for
 * the gateway's owner hash. The operator provisions rrcpd with these (the
 * INI shape mirrors the rrcpd share-config format, so sections paste
 * nearly verbatim). The reverse direction — tokens for gateway-owned
 * delivery areas — parses with the same reader.
 */
import { RELATION_READ, RELATION_WRITE, ShareAuthority } from "./rrcp-wire.js";

/** Shares the device grants to the gateway. */
export const GRANTED_SHARES = ["fetch-out", "fetch-in"];

const HEX32_RE = /^[0-9a-f]{32}$/;
const HEX64_RE = /^[0-9a-f]{64}$/;
const HEX128_RE = /^[0-9a-f]{128}$/;

/**
 * @typedef {Object} ProvisioningBundle
 * @property {string} peer 32-hex transport destination hash of the grantee
 * @property {string} owner 32-hex owner anchor hash (device identity hash)
 * @property {string} salt 64-hex namespace salt
 * @property {string} publicKey 128-hex owner public key
 * @property {Record<string, Record<string, string>>} shares share → relation → token
 */

/**
 * Converts hex to bytes. Exported for provisioning consumers that feed
 * parsed bundle fields into @reticulum/rrcp constructors.
 * @param {string} hex
 * @returns {Uint8Array}
 */
export function hexToBytes(hex) {
	const bytes = new Uint8Array(hex.length / 2);
	for (let i = 0; i < bytes.length; i++) {
		bytes[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
	}
	return bytes;
}

/**
 * Builds the provisioning bundle the gateway operator needs: the device
 * trust root plus read and write grants on every granted share, minted for
 * the peer's owner hash.
 * @param {Object} options
 * @param {import('@reticulum/core').Identity} options.identity the device identity
 * @param {string} options.saltHex the device's 64-hex namespace salt
 * @param {string} options.peerHash 32-hex owner hash of the gateway node
 * @returns {Promise<string>} the bundle text
 */
export async function buildGatewayBundle({ identity, saltHex, peerHash }) {
	if (!HEX32_RE.test(peerHash)) {
		throw new Error("peer hash must be 32 hex characters");
	}
	const salt = hexToBytes(saltHex);
	const grantee = hexToBytes(peerHash);
	/** @type {Record<string, Record<string, string>>} */
	const shares = {};
	for (const share of GRANTED_SHARES) {
		const authority = new ShareAuthority(share, identity, salt);
		shares[share] = {
			read: await authority.mint(RELATION_READ, grantee),
			write: await authority.mint(RELATION_WRITE, grantee),
		};
	}
	return serializeProvisioning({
		peer: peerHash,
		owner: Array.from(identity.identityHash, (b) =>
			b.toString(16).padStart(2, "0"),
		).join(""),
		salt: saltHex,
		publicKey: Array.from(identity.publicKey, (b) =>
			b.toString(16).padStart(2, "0"),
		).join(""),
		shares,
	});
}

/**
 * Serializes a provisioning bundle as INI-style plain text, mirroring the
 * rrcpd share-config format.
 * @param {ProvisioningBundle} bundle
 * @returns {string}
 */
export function serializeProvisioning(bundle) {
	/** @type {string[]} */
	const lines = [
		"# obsidian-rrcp provisioning for rrcpd",
		"# transport destination hash of this device (--peer)",
		`peer=${bundle.peer}`,
		"# device owner anchor: identity hash (32 hex) and public key (128 hex)",
		`owner=${bundle.owner}`,
		`public_key=${bundle.publicKey}`,
		"# namespace salt for cap verification",
		`salt=${bundle.salt}`,
	];
	for (const [share, tokens] of Object.entries(bundle.shares)) {
		lines.push(`[share:${share}]`);
		for (const [relation, token] of Object.entries(tokens)) {
			lines.push(`${relation}=${token}`);
		}
	}
	return `${lines.join("\n")}\n`;
}

/**
 * Parses a provisioning bundle. Throws on malformed lines; unknown shares
 * and relations are kept as parsed, since grants may name shares this
 * build does not mount.
 * @param {string} text
 * @returns {ProvisioningBundle}
 */
export function parseProvisioning(text) {
	/** @type {ProvisioningBundle} */
	const bundle = {
		peer: "",
		owner: "",
		salt: "",
		publicKey: "",
		shares: {},
	};
	let share = null;
	for (const raw of text.split("\n")) {
		const line = raw.trim();
		if (line.length === 0 || line.startsWith("#") || line.startsWith(";")) {
			continue;
		}
		const header = /^\[share:([^\]]+)\]$/.exec(line);
		if (header) {
			share = header[1];
			bundle.shares[share] = {};
			continue;
		}
		const eq = line.indexOf("=");
		if (eq <= 0) {
			throw new Error(`malformed provisioning line: ${JSON.stringify(line)}`);
		}
		const key = line.slice(0, eq);
		const value = line.slice(eq + 1);
		if (key === "peer" || key === "owner") {
			if (!HEX32_RE.test(value)) {
				throw new Error(`malformed ${key} hash in provisioning bundle`);
			}
			bundle[key] = value;
		} else if (key === "salt") {
			if (!HEX64_RE.test(value)) {
				throw new Error("malformed salt in provisioning bundle");
			}
			bundle.salt = value;
		} else if (key === "public_key") {
			if (!HEX128_RE.test(value)) {
				throw new Error("malformed public key in provisioning bundle");
			}
			bundle.publicKey = value;
		} else if (share !== null) {
			bundle.shares[share][key] = value;
		} else {
			throw new Error(`unknown provisioning key: ${JSON.stringify(key)}`);
		}
	}
	if (!HEX32_RE.test(bundle.peer) || !HEX64_RE.test(bundle.salt)) {
		throw new Error("provisioning bundle missing peer or salt");
	}
	return bundle;
}
