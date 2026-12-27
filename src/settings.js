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
 */

/** @type {RrcpSettings} */
export const DEFAULT_SETTINGS = {
	interfaces: [{ type: "websocket", url: DEFAULT_GATEWAY_URL }],
	rootFolder: DEFAULT_ROOT,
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
