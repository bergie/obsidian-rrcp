/**
 * Browser-safe wire imports from @reticulum/rrcp.
 * SPDX-License-Identifier: EUPL-1.2
 *
 * The RNS convergence layer (SPEC.md §4.1), the execution dispatcher (§5),
 * and the Dacar authorization layer (§5) are not re-exported from the
 * package root, so they load by file path here — the same shim pattern as
 * src/rrcp-sync.js. The transport layer is pure @reticulum/core (no Node
 * dependencies), so it bundles mobile-safe.
 *
 * The package ships no type declarations for these sources; the re-exports
 * below carry a hand-maintained type surface (same contract as
 * src/rrcp.d.ts). Keep it in step with the API the plugin uses.
 */

// @ts-expect-error — no declarations shipped for the package sources.
import * as authSource from "../node_modules/@reticulum/rrcp/src/auth.js";
// @ts-expect-error — no declarations shipped for the package sources.
import * as dispatcherSource from "../node_modules/@reticulum/rrcp/src/dispatcher.js";
// @ts-expect-error — no declarations shipped for the package sources.
import * as handlersSource from "../node_modules/@reticulum/rrcp/src/handlers.js";
// @ts-expect-error — no declarations shipped for the package sources.
import * as transportSource from "../node_modules/@reticulum/rrcp/src/transport.js";

/**
 * @typedef {import('@reticulum/core').Identity} RnsIdentity
 */

/**
 * The RNS convergence layer for one spool (§4.1). Created with
 * `Transport.create({identity, spool, dispatcher, rns, ...})`.
 *
 * @typedef {Object} TransportInstance
 * @property {Uint8Array} destinationHash this node's transport hash
 * @property {() => Promise<void>} announce announce the destination
 * @property {(peerIdentityHash: string | Uint8Array, options?: {timeoutMs?: number}) => Promise<void>} connect
 * @property {(destinationHash: string | Uint8Array) => boolean} hasLinkTo
 * @property {(destinationHash: string | Uint8Array, windowMs?: number) => boolean} recentlyDialled
 * @property {unknown[]} links active links
 * @property {(link: unknown, options?: {timeoutMs?: number}) => Promise<void>} drain
 * @property {(timeout?: number) => Promise<void>} retryCustody
 */

/**
 * The RNS convergence layer for one spool, constructed via
 * `Transport.create(...)` (rrcp src/transport.js).
 *
 * @typedef {{ create(options: { identity: RnsIdentity, spool: unknown, dispatcher: unknown, rns: unknown, maxGrade?: string, maxBytes?: number | null, appName?: string, aspect?: string, now?: number | (() => number), stamps?: boolean, custodyRetry?: number }): Promise<TransportInstance> }} TransportStatic
 */

/**
 * Mints self-signed caps for shares this node owns (§5).
 *
 * @typedef {Object} ShareAuthorityInstance
 * @property {(relation: string, granteeHash: Uint8Array) => Promise<string>} mint
 */

/**
 * @typedef {{ new (share: string, ownerIdentity: RnsIdentity, salt?: Uint8Array, clock?: { now(): bigint }): ShareAuthorityInstance }} ShareAuthorityStatic
 */

/**
 * Receiver-side policy verifying inbound caps against owner anchors (§5).
 *
 * @typedef {Object} SharePolicyInstance
 * @property {(objectId: string, relation: string, token: string, identityHash: Uint8Array) => Promise<void>} authorizeObject
 */

/**
 * @typedef {{ new (ownerHash: Uint8Array | Uint8Array[], salt: Uint8Array, ownerPublicKey: Uint8Array | Map<Uint8Array, Uint8Array> | Uint8Array[]): SharePolicyInstance }} SharePolicyStatic
 */

const typedTransport =
	/** @type {{ Transport: TransportStatic, EXEC_PATH: string, SMALL_JOB_BYTES: number }} */ (
		/** @type {any} */ (transportSource)
	);
const typedDispatcher =
	/** @type {{ Dispatcher: { new (spool: unknown, policy: unknown, handlers: Record<string, unknown>): unknown } }} */ (
		/** @type {any} */ (dispatcherSource)
	);
const typedAuth = /** @type {{
	ShareAuthority: ShareAuthorityStatic,
	SharePolicy: SharePolicyStatic,
	ProvisionedCaps: { create(ownerHash: Uint8Array, salt: Uint8Array, ownerPublicKey: Uint8Array, identityHash: Uint8Array, options?: { share?: string | null, caps?: Record<string, string> }): Promise<{ mint(relation: string): Promise<string> }> },
	MissingCapError: typeof Error,
	RELATION_READ: string,
	RELATION_WRITE: string,
	shareObject: (share: string) => string,
}} */ (/** @type {any} */ (authSource));
const typedHandlers =
	/** @type {{ buildHandlers: (mounts: Record<string, { engine: unknown, authority: unknown }>, spool: unknown, identityHash: Uint8Array, options?: { policy?: unknown, identity?: RnsIdentity | null, contentStore?: { applyBatch(payload: Uint8Array): Promise<Record<string, number>> } | null, ttl?: number, now?: number | (() => number) }) => Record<string, unknown>, ShareMount: { new (engine: unknown, authority: unknown): { engine: unknown, authority: unknown, share: string } } }} */ (
		/** @type {any} */ (handlersSource)
	);

/** Path registered for small control jobs (§4.1). */
export const EXEC_PATH = typedTransport.EXEC_PATH;
/** The RNS convergence layer for one spool. */
export const Transport = typedTransport.Transport;
/** The §5 execution dispatcher. */
export const Dispatcher = typedDispatcher.Dispatcher;
/** Build the allowlisted §6 command handlers over share mounts. */
export const buildHandlers = typedHandlers.buildHandlers;
/** The handlers.js share mount record (engine + authority). */
export const ShareMount = typedHandlers.ShareMount;
/** Mints self-signed caps for shares this node owns. */
export const ShareAuthority = typedAuth.ShareAuthority;
/** Receiver-side policy verifying inbound caps. */
export const SharePolicy = typedAuth.SharePolicy;
/** Interface twin of ShareAuthority for provisioned grants. */
export const ProvisionedCaps = typedAuth.ProvisionedCaps;
/** Thrown when a read-only mount cannot mint a required cap. */
export const MissingCapError = typedAuth.MissingCapError;
/** The read relation. */
export const RELATION_READ = typedAuth.RELATION_READ;
/** The write relation. */
export const RELATION_WRITE = typedAuth.RELATION_WRITE;
/** The Dacar object id of a sync share. */
export const shareObject = typedAuth.shareObject;
