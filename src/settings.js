/**
 * Plugin settings model.
 * SPDX-License-Identifier: EUPL-1.2
 */

import { DEFAULT_ROOT } from "./workspace.js";

export const DEFAULT_GATEWAY_URL = "wss://cloud.lille-oe.de";

/**
 * One Reticulum interface. A node dials every configured interface and
 * routes packets over all of them; more transport types arrive later
 * (TCP through @reticulum/node on desktop, proposal §3.1).
 *
 * @typedef {object} InterfaceSettings
 * @property {"websocket"} type - Interface transport type.
 * @property {string} url - Dial URL for the interface.
 */

/**
 * @typedef {object} RrcpSettings
 * @property {InterfaceSettings[]} interfaces - Reticulum interfaces to dial.
 * @property {string} rootFolder - Vault folder that holds the RRCP workspace.
 * @property {string} peerHash - Transport destination hash of the sync peer.
 * @property {string} syncSalt - 64-hex namespace salt for cap minting.
 * @property {string} gatewayProvisioning - Pasted provisioning bundle from the gateway operator.
 */

/** @type {RrcpSettings} */
export const DEFAULT_SETTINGS = {
	interfaces: [{ type: "websocket", url: DEFAULT_GATEWAY_URL }],
	rootFolder: DEFAULT_ROOT,
	peerHash: "",
	syncSalt: "",
	gatewayProvisioning: "",
};

/**
 * Coerces persisted interface entries into valid settings. Entries with an
 * unknown type or an empty URL are dropped, so a corrupted document cannot
 * break plugin load.
 * @param {unknown} value
 * @returns {InterfaceSettings[]}
 */
export function coerceInterfaces(value) {
	if (!Array.isArray(value)) return [];
	/** @type {InterfaceSettings[]} */
	const result = [];
	for (const entry of value) {
		if (typeof entry !== "object" || entry === null) continue;
		const record = /** @type {Record<string, unknown>} */ (entry);
		if (record.type !== "websocket") continue;
		if (typeof record.url !== "string" || record.url.length === 0) continue;
		result.push({ type: "websocket", url: record.url });
	}
	return result;
}

const HASH32_RE = /^[0-9a-f]{32}$/;
const SALT_RE = /^[0-9a-f]{64}$/;

/**
 * Coerces a persisted peer transport destination hash. Invalid values
 * become the empty string (no peer).
 * @param {unknown} value
 * @returns {string}
 */
export function coercePeerHash(value) {
	return typeof value === "string" && HASH32_RE.test(value) ? value : "";
}

/**
 * Coerces a persisted namespace salt. Invalid values become the empty
 * string (no salt yet).
 * @param {unknown} value
 * @returns {string}
 */
export function coerceSalt(value) {
	return typeof value === "string" && SALT_RE.test(value) ? value : "";
}

/**
 * Coerces a pasted provisioning bundle: any string is kept; parsing and
 * validation happen when the wire boots.
 * @param {unknown} value
 * @returns {string}
 */
export function coerceProvisioning(value) {
	return typeof value === "string" ? value : "";
}

/**
 * Generates a fresh 64-hex namespace salt for cap minting.
 * @returns {string}
 */
export function generateSaltHex() {
	const bytes = crypto.getRandomValues(new Uint8Array(32));
	return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}
