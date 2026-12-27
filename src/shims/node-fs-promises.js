/**
 * Browser-safe stub for node:fs/promises.
 * SPDX-License-Identifier: EUPL-1.2
 *
 * The esbuild bundle aliases node:fs/promises here, because @reticulum/rrcp
 * imports its Node filesystem adapter for default parameter values even when
 * the caller injects its own FS (the plugin always injects VaultFs). Obsidian
 * mobile has no Node runtime, so the bundle must not require Node builtins.
 * Any accidental use of the Node adapter throws instead of failing silently.
 */

/**
 * @param {string} name
 * @returns {(...args: unknown[]) => Promise<never>}
 */
const unavailable = (name) => async () => {
	throw new Error(
		`node:fs/promises.${name} is unavailable in the Obsidian bundle`,
	);
};

export const mkdir = unavailable("mkdir");
export const readdir = unavailable("readdir");
export const readFile = unavailable("readFile");
export const writeFile = unavailable("writeFile");
export const appendFile = unavailable("appendFile");
export const stat = unavailable("stat");
export const lstat = unavailable("lstat");
export const unlink = unavailable("unlink");
export const rename = unavailable("rename");
export const rm = unavailable("rm");
export const cp = unavailable("cp");
