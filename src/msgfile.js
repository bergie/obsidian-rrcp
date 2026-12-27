/**
 * Plaintext spool message codec (docs/utility.md §7.6).
 * SPDX-License-Identifier: EUPL-1.2
 *
 * Port of volvelle-gateway lib/msgfile.js, kept byte-compatible so files
 * written by the plugin parse on the gateway and vice versa: `key: value`
 * headers, one blank line, flat body (`key: value`, single-space
 * continuation lines, tab-delimited rows), final line `--end--`.
 * Limits: 2048 bytes per message, 32 pending files per directory.
 */

export const MSG_MAX_BYTES = 2048;
export const MSG_MAX_PENDING = 32;
export const END_MARKER = "--end--";

/**
 * @typedef {Object} MsgFile
 * @property {Record<string, string>} headers
 * @property {Record<string, string | string[] | string[][]>} body
 */

/**
 * Parse a plaintext spool message into headers and body.
 *
 * @param {Uint8Array} bytes
 * @param {string} source component id for error messages
 * @returns {{ ok: true, value: MsgFile } | { ok: false, reason: string }}
 */
export function parseMsgFile(bytes, source) {
	if (bytes.length > MSG_MAX_BYTES) {
		return {
			ok: false,
			reason: `${source}: message is ${bytes.length} bytes, limit ${MSG_MAX_BYTES}`,
		};
	}
	let text;
	try {
		text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
	} catch {
		return { ok: false, reason: `${source}: message is not valid UTF-8` };
	}
	// Trim a single trailing newline after the --end-- marker, if present.
	let trimmed = text;
	if (trimmed.endsWith("\n")) trimmed = trimmed.slice(0, -1);
	if (!trimmed.endsWith(END_MARKER)) {
		return { ok: false, reason: `${source}: missing ${END_MARKER} terminator` };
	}
	trimmed = trimmed.slice(0, -END_MARKER.length).replace(/\n+$/, "");
	const sections = trimmed.split("\n\n");
	if (sections.length !== 2) {
		return {
			ok: false,
			reason: `${source}: expected one blank line between headers and body`,
		};
	}
	/** @type {Record<string, string>} */
	const headers = {};
	const headerErr = parseSection(sections[0], headers);
	if (headerErr)
		return { ok: false, reason: `${source}: headers: ${headerErr}` };
	/** @type {Record<string, string | string[] | string[][]>} */
	const body = {};
	const bodyErr = parseSection(sections[1], body);
	if (bodyErr) return { ok: false, reason: `${source}: body: ${bodyErr}` };
	return { ok: true, value: { headers, body } };
}

/**
 * @param {string} section
 * @param {Record<string, string | string[] | string[][]>} into
 * @returns {string | null} error reason or null on success
 */
function parseSection(section, into) {
	/** @type {string | null} */
	let lastKey = null;
	for (const line of section.split("\n")) {
		if (line === "") continue;
		if (line.startsWith(" ")) {
			// Single-space continuation of the previous value.
			if (lastKey === null) {
				return `continuation before any key: ${JSON.stringify(line)}`;
			}
			into[lastKey] = `${into[lastKey]}\n${line.slice(1)}`;
			continue;
		}
		const rowMatch = /^([^:\t]+):\t(.*)$/.exec(line);
		if (rowMatch) {
			// Tab-delimited row under its key: `key:\tcell\tcell`.
			const key = rowMatch[1];
			const cells = rowMatch[2].split("\t");
			into[key] = pushRow(into[key], cells);
			lastKey = key;
			continue;
		}
		if (line.includes("\t")) {
			// Tab-delimited continuation row belongs to the previous key.
			if (lastKey === null) {
				return `row before any key: ${JSON.stringify(line)}`;
			}
			into[lastKey] = pushRow(into[lastKey], line.split("\t"));
			continue;
		}
		const sep = line.indexOf(":");
		if (sep === -1) {
			return `expected key: value, got ${JSON.stringify(line)}`;
		}
		if (sep === 0) return `empty key in ${JSON.stringify(line)}`;
		const key = line.slice(0, sep);
		if (key in into) return `duplicate key ${key}`;
		into[key] = line.slice(sep + 2).trimStart();
		lastKey = key;
	}
	return null;
}

/**
 * Appends one tab-row to a section value, widening scalar → row → rows.
 * @param {string | string[] | string[][] | undefined} existing
 * @param {string[]} cells
 * @returns {string | string[] | string[][]}
 */
function pushRow(existing, cells) {
	if (Array.isArray(existing) && Array.isArray(existing[0])) {
		const rows = /** @type {string[][]} */ (existing);
		rows.push(cells);
		return rows;
	}
	if (Array.isArray(existing)) {
		return [[.../** @type {string[]} */ (existing)], cells];
	}
	if (existing !== undefined) {
		return [[/** @type {string} */ (existing)], cells];
	}
	return [cells];
}

/**
 * Serialize headers and body back to the plaintext format.
 *
 * Header values must be scalars; body values may also be string arrays
 * (tab-delimited single row) or arrays of string arrays (multiple rows).
 * Anything else is unrepresentable in the flat subset.
 *
 * @param {Record<string, unknown>} record
 * @param {{ headerKeys?: string[], retain?: boolean }} options
 *   headerKeys: keys routed into the header section (default: id, schema,
 *   account, in-reply-to, ref); retain: emit `retain: 1`
 * @returns {{ ok: true, value: string } | { ok: false, reason: string }}
 */
export function serializeMsgFile(record, options = {}) {
	const headerKeys = new Set(
		options.headerKeys ?? ["id", "schema", "account", "in-reply-to", "ref"],
	);
	/** @type {string[]} */
	const headerLines = [];
	/** @type {string[]} */
	const bodyLines = [];
	for (const [key, rawBase] of Object.entries(record)) {
		let raw = rawBase;
		if (raw === null || raw === undefined) continue;
		if (headerKeys.has(key)) {
			if (key === "retain" && options.retain) {
				headerLines.push("retain: 1");
				continue;
			}
			if (
				typeof raw !== "string" &&
				typeof raw !== "number" &&
				typeof raw !== "boolean"
			) {
				return { ok: false, reason: `header ${key} must be a scalar` };
			}
			if (typeof raw === "boolean") raw = raw ? 1 : 0;
			const line = `${key}: ${raw}`;
			if (line.includes("\n") || line.includes("\t")) {
				return { ok: false, reason: `header ${key} contains newline or tab` };
			}
			headerLines.push(line);
			continue;
		}
		if (Array.isArray(raw)) {
			if (raw.length === 0) {
				bodyLines.push(`${key}:`);
				continue;
			}
			const rows = /** @type {unknown[]} */ (raw).every((row) =>
				Array.isArray(row),
			)
				? /** @type {unknown[][]} */ (raw)
				: [/** @type {unknown[]} */ (raw)];
			for (const row of rows) {
				if (
					!row.every(
						(cell) => typeof cell === "string" || typeof cell === "number",
					)
				) {
					return { ok: false, reason: `body ${key} rows must be scalars` };
				}
				const line = `${key}:\t${row.join("\t")}`;
				if (line.length > MSG_MAX_BYTES) {
					return { ok: false, reason: `body ${key} exceeds the message limit` };
				}
				bodyLines.push(line);
			}
			continue;
		}
		if (typeof raw === "object") {
			return {
				ok: false,
				reason: `body ${key} is not representable in the flat spool subset`,
			};
		}
		let text = typeof raw === "boolean" ? (raw ? "1" : "0") : String(raw);
		if (text.includes("\n")) {
			// Fold: single-space continuation lines.
			text = text.split("\n").join("\n ");
		}
		if (text.includes("\t")) {
			return {
				ok: false,
				reason: `body ${key} contains a tab; use row arrays for tabular data`,
			};
		}
		bodyLines.push(`${key}: ${text}`);
	}
	const headerText = headerLines.join("\n");
	const bodyText = bodyLines.join("\n");
	const text = `${headerText}\n\n${bodyText}${bodyText ? "\n" : ""}${END_MARKER}\n`;
	const byteLength = new TextEncoder().encode(text).length;
	if (byteLength > MSG_MAX_BYTES) {
		return {
			ok: false,
			reason: `serialized message is ${byteLength} bytes, limit ${MSG_MAX_BYTES}`,
		};
	}
	return { ok: true, value: text };
}
