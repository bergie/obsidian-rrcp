/**
 * Hand-maintained ambient types for @reticulum/rrcp.
 * SPDX-License-Identifier: EUPL-1.2
 *
 * The package ships no type declarations and its exports map has no types
 * condition, so tsc under nodenext cannot take its JavaScript entry. Keep
 * this surface in step with the package API the plugin uses.
 */
declare module "@reticulum/rrcp" {
	export const SEEN_HORIZON_SECONDS: number;
	export class SpoolError extends Error {}

	/** Minimal shape of the async FS contract (src/fs/node.js typedef). */
	export interface RrcpFs {
		mkdir(path: string, options?: { recursive?: boolean }): Promise<void>;
		readdir(path: string): Promise<string[]>;
		readFile(path: string): Promise<Uint8Array>;
		writeFile(path: string, data: Uint8Array): Promise<void>;
		appendFile(path: string, data: Uint8Array): Promise<void>;
		stat(path: string): Promise<{
			isDirectory(): boolean;
			size: number;
			mtimeMs?: number;
		}>;
		unlink(path: string): Promise<void>;
		rename(from: string, to: string): Promise<void>;
		sync?(path: string): Promise<void>;
	}

	export class Spool {
		constructor(root: string, fs?: RrcpFs);
		get ready(): Promise<void>;
		enqueue(envelope: Envelope): Promise<string>;
		jobs(
			queue?: "tx" | "custody" | "rx",
		): Promise<Array<{ envelope: Envelope; path: string }>>;
		receive(data: Uint8Array): Promise<unknown>;
		hasSeen(marker: string): Promise<boolean>;
		markSeen(marker: string): Promise<void>;
		pruneSeen(now: number, horizon?: number): Promise<void>;
		writeSynced(path: string, data: Uint8Array): Promise<void>;
		syncDir(name: string): Promise<void>;
	}

	export class Envelope {
		/** @param fields envelope header fields @param payload body bytes */
		constructor(fields: Record<string, string>, payload?: Uint8Array);
		serialize(): Uint8Array;
		readonly filename: string;
	}
}
