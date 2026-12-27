/**
 * Reticulum RRCP sync and spooler plugin for Obsidian.
 * Scope and phases: docs/proposal_obsidian_rrcp.md
 * SPDX-License-Identifier: EUPL-1.2
 */

import { Identity, Reticulum, toHex } from "@reticulum/core";
import { WebSocketClientInterface } from "@reticulum/core/src/interfaces/websocket.js";
import { useWasmStamper } from "@reticulum/wasm-stamper";
import { Notice, Plugin, PluginSettingTab, Setting } from "obsidian";
import { FetchQueue } from "./fetchqueue.js";
import { VaultFs } from "./fs.js";
import {
	buildGatewayBundle,
	hexToBytes,
	parseProvisioning,
} from "./provision.js";
import { ReadLater } from "./readlater.js";
import { ContentStore } from "./rrcp-sync.js";
import { ProvisionedCaps } from "./rrcp-wire.js";
import {
	coerceInterfaces,
	coercePeerHash,
	coerceProvisioning,
	coerceSalt,
	DEFAULT_GATEWAY_URL,
	DEFAULT_SETTINGS,
	generateSaltHex,
} from "./settings.js";
import { SyncMounts } from "./shares.js";
import { RnsStorageAdapter } from "./storage.js";
import { SyncWire } from "./syncwire.js";
import { DEFAULT_ROOT, RrcpWorkspace, WORKSPACE_PATHS } from "./workspace.js";

/** @typedef {import('./settings.js').InterfaceSettings} InterfaceSettings */
/** @typedef {import('./settings.js').RrcpSettings} RrcpSettings */

/** @typedef {"off"|"connecting"|"online"|"offline"} ConnectionState */

/** @type {Record<ConnectionState, string>} */
const STATUS_LABELS = {
	off: "RRCP: off",
	connecting: "RRCP: connecting",
	online: "RRCP: online",
	offline: "RRCP: offline",
};

/**
 * External schemes the spool can serve (proposal §3.4). Anything else —
 * obsidian, mailto, tel, file — opens normally and is never queued.
 * @type {string[]}
 */
const EXTERNAL_SCHEMES = ["http", "https", "gemini", "bon"];

export default class RrcpPlugin extends Plugin {
	/** @type {RrcpSettings} */
	settings = { ...DEFAULT_SETTINGS };

	/** @type {RnsStorageAdapter|null} */
	storage = null;

	/** @type {VaultFs|null} */
	fs = null;

	/** @type {RrcpWorkspace|null} */
	workspace = null;

	/** @type {FetchQueue|null} */
	queue = null;

	/** @type {SyncMounts|null} */
	sync = null;

	/** @type {ReadLater|null} */
	readLater = null;

	/** @type {Identity|null} */
	identity = null;

	/** @type {boolean} */
	identityFailed = false;

	/** @type {Reticulum|null} */
	rns = null;

	/** @type {WebSocketClientInterface[]} */
	ifaces = [];

	/** @type {Set<WebSocketClientInterface>} */
	onlineIfaces = new Set();

	/** @type {number|null} */
	restartTimer = null;

	/** @type {HTMLElement|null} */
	statusEl = null;

	async onload() {
		// RNS 1.6.2 announce and path-request stamps are proof-of-work; the
		// default WebCrypto engine would mine the first announce inline for
		// tens of seconds. The WASM engine keeps stamps on (spec-correct,
		// fleet-consistent) with main-thread blocks bounded at ~8 ms.
		useWasmStamper();
		const data = await this.loadData();
		if (Array.isArray(data?.interfaces)) {
			this.settings.interfaces = coerceInterfaces(data.interfaces);
		}
		if (typeof data?.rootFolder === "string" && data.rootFolder.length > 0) {
			this.settings.rootFolder = data.rootFolder;
		}
		this.settings.peerHash = coercePeerHash(data?.peerHash);
		this.settings.syncSalt = coerceSalt(data?.syncSalt);
		this.settings.gatewayProvisioning = coerceProvisioning(
			data?.gatewayProvisioning,
		);
		this.storage = new RnsStorageAdapter(this);
		this.statusEl = this.addStatusBarItem();
		this.setConnectionStatus("off");
		await this.ensureIdentity();
		await this.setupWorkspace();
		this.drainCompletions();
		this.scanShares();
		this.registerInterval(
			window.setInterval(() => {
				void this.drainCompletions();
				void this.scanShares("routes");
				void this.runWirePass();
			}, 5000),
		);
		this.registerInterval(
			window.setInterval(() => void this.announceWire(), 30000),
		);
		this.registerInterval(
			window.setInterval(() => {
				void this.scanShares("areas");
				void this.materializeReadLater();
			}, 60000),
		);
		this.registerDomEvent(
			document,
			"click",
			(event) => this.onLinkClick(event),
			{ capture: true },
		);
		this.addSettingTab(new RrcpSettingTab(this.app, this));
		if (this.settings.interfaces.length > 0) {
			await this.connectTransport();
		}
	}

	onunload() {
		// Obsidian does not await unload. disconnectTransport stops the
		// reconnect loops and closes the sockets before the engine is dropped.
		if (this.restartTimer !== null) {
			window.clearTimeout(this.restartTimer);
			this.restartTimer = null;
		}
		void this.disconnectTransport();
	}

	/**
	 * Builds the rooted vault filesystem adapter and creates the RRCP
	 * workspace tree inside the vault (proposal §3.2).
	 * @returns {Promise<void>}
	 */
	async setupWorkspace() {
		if (!this.app?.vault?.adapter) return;
		try {
			this.fs = new VaultFs(this.app.vault.adapter, this.settings.rootFolder);
			this.workspace = new RrcpWorkspace(this.fs, this.settings.rootFolder);
			await this.workspace.init();
			this.queue = new FetchQueue(this.fs);
			if (this.identity) {
				this.readLater = new ReadLater(this.fs, this.queue.cache);
				// Sync mounts need the identity: the version-vector node name is the
				// identity hash, so it stays stable for the life of the identity.
				this.sync = new SyncMounts(this.fs, toHex(this.identity.identityHash));
				await this.sync.load();
				await this.sync.scanRoutes();
			}
		} catch (error) {
			this.fs = null;
			this.workspace = null;
			this.queue = null;
			this.readLater = null;
			this.sync = null;
			new Notice("RRCP: could not create the workspace folder");
			console.error("[obsidian-rrcp] workspace init failed", error);
		}
	}

	// TODO Phase 4: file-sync folder shares via the file-sync profile (proposal §3.3)
	// TODO Phase 4: receive content-sync deliveries into read-later/new (proposal §3.3, §3.4)
	// TODO Phase 4: file-sync folder shares via the file-sync profile (proposal §3.3)
	// TODO Later: Obsidian desktop runs in Electron with Node available —
	// evaluate the TCP and other transports from @reticulum/node as additional
	// interface types next to WebSocket.

	/**
	 * Click-time pipeline (proposal §3.4): resolve the clicked anchor, and for
	 * spoolable external URLs queue a fetch job on a cache miss. The link
	 * itself opens normally in every case — queueing is additive.
	 * @param {MouseEvent} event
	 * @returns {void}
	 */
	onLinkClick(event) {
		if (event.defaultPrevented || event.button !== 0) return;
		const target = event.target;
		if (!(target instanceof Element)) return;
		const anchor = target.closest("a");
		if (!(anchor instanceof HTMLAnchorElement)) return;
		const href = anchor.href;
		if (!href) return;
		let parsed;
		try {
			parsed = new URL(href);
		} catch {
			return;
		}
		if (!EXTERNAL_SCHEMES.includes(parsed.protocol.replace(":", ""))) return;
		void this.handleLinkClick(parsed.href);
	}

	/**
	 * Queues one clicked URL on a cache miss. The plugin does not fetch: the
	 * job file is carried to the gateway, which fetches and stores the
	 * document and writes a completion record back. Never throws: a failure
	 * to queue must not break the click.
	 * @param {string} url
	 * @returns {Promise<void>}
	 */
	async handleLinkClick(url) {
		if (!this.queue) return;
		try {
			const outcome = await this.queue.queueOnMiss(url);
			if (outcome === "queued") {
				new Notice("Queued via spool");
			}
		} catch (error) {
			console.warn("[obsidian-rrcp] link queueing failed", error);
		}
	}

	/**
	 * Drains inbound fetch completion records into the URL cache. Runs on a
	 * slow interval; errors stay non-fatal. The gateway fetches; these
	 * records are its back-channel (docs/reader.md §9.1). Each processed
	 * record surfaces as a non-intrusive notice (proposal §3.4).
	 * @returns {Promise<void>}
	 */
	async drainCompletions() {
		if (!this.queue) return;
		try {
			const { processed } = await this.queue.drainCompletions();
			for (const record of processed) {
				console.info("[obsidian-rrcp] fetch completion", record);
				if (record.state === "DONE") {
					new Notice(`Saved for later: ${record.url}`);
				} else if (record.state === "REVERIFY") {
					new Notice(`Already saved: ${record.url}`);
				} else if (record.state === "NEEDS_BROWSER") {
					new Notice(`Needs a browser: ${record.url}`);
				} else {
					new Notice(`Fetch failed: ${record.url}`);
				}
			}
		} catch (error) {
			console.warn("[obsidian-rrcp] completion drain failed", error);
		}
	}

	/**
	 * Scans the file-sync share indexes. Routes ride the fast cadence, the
	 * delivery areas the slow one (proposal §3.3). Errors stay non-fatal.
	 * @param {"routes"|"areas"|"all"} [group]
	 * @returns {Promise<void>}
	 */
	async scanShares(group = "all") {
		if (!this.sync) return;
		try {
			if (group === "routes") await this.sync.scanRoutes();
			else if (group === "areas") await this.sync.scanAreas();
			else await this.sync.scanAll();
		} catch (error) {
			console.warn("[obsidian-rrcp] share scan failed", error);
		}
	}

	/**
	 * Materializes delivered content-sync articles into read-later notes.
	 * Errors stay non-fatal.
	 * @returns {Promise<void>}
	 */
	async materializeReadLater() {
		if (!this.readLater) return;
		try {
			const { materialized } = await this.readLater.materializeAll();
			for (const name of materialized) {
				console.info("[obsidian-rrcp] saved for later:", name);
			}
		} catch (error) {
			console.warn("[obsidian-rrcp] read-later materialize failed", error);
		}
	}

	/**
	 * Provisions the leaf-node identity: loads it from the plugin document on
	 * later runs, generates and persists it on the first run (proposal §3.1).
	 * Runs regardless of connectivity, so the identity can be shared for Dacar
	 * capability grants before the transport connects.
	 * @returns {Promise<void>}
	 */
	async ensureIdentity() {
		if (this.identity || !this.storage) return;
		try {
			const identity = await Identity.loadOrGenerate(this.storage);
			identity.setAppData("Obsidian RRCP");
			this.identity = identity;
			this.identityFailed = false;
		} catch (error) {
			this.identityFailed = true;
			new Notice("RRCP: identity provisioning failed");
			console.error("[obsidian-rrcp] identity provisioning failed", error);
		}
	}

	/**
	 * Starts the Reticulum engine and dials every configured interface. The
	 * engine routes packets over all of them (proposal §3.1). A failed dial
	 * leaves its interface to the auto-reconnect loop.
	 * @returns {Promise<void>}
	 */
	async connectTransport() {
		if (this.rns || !this.storage) return;
		const entries = this.settings.interfaces.filter(
			(entry) => entry.type === "websocket" && entry.url.length > 0,
		);
		if (entries.length === 0) return;
		this.setConnectionStatus("connecting");
		try {
			await this.ensureIdentity();
			if (!this.identity) throw new Error("no identity available");
			const rns = new Reticulum({ storageAdapter: this.storage });
			this.rns = rns;
			/** @type {WebSocketClientInterface[]} */
			const created = [];
			for (const entry of entries) {
				const iface = new WebSocketClientInterface({ url: entry.url });
				this.wireInterfaceEvents(iface);
				created.push(iface);
			}
			this.ifaces = created;
			// Register before dialing, so packets that arrive during the dial
			// window are not dropped.
			for (const iface of created) {
				rns.addInterface(iface, true);
			}
			await Promise.allSettled(created.map((iface) => iface.connect()));
			if (this.rns !== rns) {
				// The transport was restarted or unloaded mid-connect.
				await this.teardownIfaces(created);
				return;
			}
			if (this.onlineIfaces.size === 0) {
				throw new Error("no interface connected");
			}
			await this.startWire(rns);
		} catch (error) {
			new Notice("RRCP: could not reach any Reticulum server");
			console.error("[obsidian-rrcp] transport connect failed", error);
			await this.disconnectTransport();
		}
	}

	/**
	 * Stops all interfaces and the engine, in that order.
	 * @returns {Promise<void>}
	 */
	async disconnectTransport() {
		await this.teardownIfaces(this.ifaces);
		this.ifaces = [];
		this.onlineIfaces.clear();
		if (this.rns) {
			const rns = this.rns;
			this.rns = null;
			try {
				await rns.stop();
			} catch (error) {
				console.warn("[obsidian-rrcp] engine stop failed", error);
			}
		}
		this.setConnectionStatus(
			this.settings.interfaces.length > 0 ? "offline" : "off",
		);
		this.wire = null;
	}

	/** @type {SyncWire|null} */
	wire = null;

	/**
	 * Boots the sync wire once the engine is live: the plugin's RRCP node
	 * role against the configured rrcpd peer (SPEC §4.1, proposal §3.3).
	 * The namespace salt generates once and persists with the settings.
	 * @param {Reticulum} rns
	 * @returns {Promise<void>}
	 */
	async startWire(rns) {
		if (!this.workspace?.spool || !this.sync || !this.identity) return;
		if (this.settings.peerHash.length === 0) return;
		await this.ensureSyncSalt();
		const provisioned = await this.buildProvisionedMounts();
		this.wire = await SyncWire.create({
			spool: this.workspace.spool,
			rns,
			identity: this.identity,
			shares: this.sync.mounts
				.filter((mount) => mount.route)
				.map((mount) => ({ share: mount.share, engine: mount.engine })),
			provisioned: provisioned.entries,
			extraAnchor: provisioned.anchor,
			contentStore: new ContentStore(WORKSPACE_PATHS.content, { fs: this.fs }),
			peerHash: this.settings.peerHash,
			saltHex: this.settings.syncSalt,
		});
		await this.wire.announce();
	}

	/**
	 * Builds the provisioned mounts for gateway-owned delivery areas from
	 * the pasted provisioning bundle. A salt mismatch means the gateway was
	 * provisioned from another device's bundle, so its caps could never
	 * verify here.
	 * @returns {Promise<{entries: {share: string, engine: import('./rrcp-sync.js').SyncEngineInstance, authority: {mint(relation: string, granteeHash?: Uint8Array): Promise<string>}}[], anchor: {ownerHash: Uint8Array, publicKey: Uint8Array}|null}>}
	 */
	async buildProvisionedMounts() {
		if (
			!this.identity ||
			!this.sync ||
			this.settings.gatewayProvisioning.length === 0
		) {
			return { entries: [], anchor: null };
		}
		const bundle = parseProvisioning(this.settings.gatewayProvisioning);
		if (bundle.salt !== this.settings.syncSalt) {
			throw new Error(
				"gateway provisioning salt mismatch — provision the gateway from this device's grants bundle",
			);
		}
		const ownerHash = hexToBytes(bundle.owner);
		const publicKey = hexToBytes(bundle.publicKey);
		/** @type {{share: string, engine: import('./rrcp-sync.js').SyncEngineInstance, authority: {mint(relation: string, granteeHash?: Uint8Array): Promise<string>}}[]} */
		const entries = [];
		for (const mount of this.sync.mounts) {
			if (mount.route) continue;
			const tokens = bundle.shares[mount.share];
			if (!tokens) continue;
			const authority = await ProvisionedCaps.create(
				ownerHash,
				hexToBytes(bundle.salt),
				publicKey,
				this.identity.identityHash,
				{ share: mount.share, caps: tokens },
			);
			entries.push({ share: mount.share, engine: mount.engine, authority });
		}
		return { entries, anchor: { ownerHash, publicKey } };
	}

	/**
	 * One wire pass: dial the peer, push share changes, drain the spool.
	 * Errors stay non-fatal.
	 * @returns {Promise<void>}
	 */
	async runWirePass() {
		if (!this.wire) return;
		try {
			await this.wire.ensureLink();
			await this.wire.syncCycle();
			await this.wire.pump();
		} catch (error) {
			console.warn("[obsidian-rrcp] wire pass failed", error);
		}
	}

	/**
	 * Re-announces the sync destination. Errors stay non-fatal.
	 * @returns {Promise<void>}
	 */
	async announceWire() {
		if (!this.wire) return;
		try {
			await this.wire.announce();
		} catch (error) {
			console.warn("[obsidian-rrcp] announce failed", error);
		}
	}

	/**
	 * Generates the namespace salt once and persists it. The salt is part
	 * of the device's cap-minting trust root (rrcp §9.4).
	 * @returns {Promise<void>}
	 */
	async ensureSyncSalt() {
		if (this.settings.syncSalt) return;
		this.settings.syncSalt = generateSaltHex();
		if (this.storage) {
			await this.storage.update((doc) => {
				doc.syncSalt = this.settings.syncSalt;
			});
		}
	}

	/**
	 * Builds the grants bundle for the gateway operator and copies it to the
	 * clipboard (proposal §3.3, rrcp §9.4 provisioning pair).
	 * @returns {Promise<void>}
	 */
	async copyGatewayGrants() {
		if (!this.identity) return;
		if (this.settings.peerHash.length === 0) {
			new Notice("RRCP: set the sync peer first");
			return;
		}
		try {
			await this.ensureSyncSalt();
			const bundle = await buildGatewayBundle({
				identity: this.identity,
				saltHex: this.settings.syncSalt,
				peerHash: this.settings.peerHash,
			});
			await navigator.clipboard.writeText(bundle);
			new Notice("RRCP: gateway grants copied");
		} catch (error) {
			console.error("[obsidian-rrcp] grant minting failed", error);
			new Notice("RRCP: could not build the grants bundle");
		}
	}

	/**
	 * Persists a new sync peer hash; the live wire picks it up per pass.
	 * @param {string} hash
	 * @returns {Promise<void>}
	 */
	async applyPeerHash(hash) {
		this.settings.peerHash = coercePeerHash(hash);
		if (this.storage) {
			await this.storage.update((doc) => {
				doc.peerHash = this.settings.peerHash;
			});
		}
		if (this.wire) {
			this.wire.peerHash = this.settings.peerHash;
		}
	}

	/**
	 * Persists a pasted provisioning bundle and restarts the transport so
	 * the wire boots with the provisioned mounts.
	 * @param {string} text
	 * @returns {Promise<void>}
	 */
	async applyGatewayProvisioning(text) {
		this.settings.gatewayProvisioning = coerceProvisioning(text);
		if (this.storage) {
			await this.storage.update((doc) => {
				doc.gatewayProvisioning = this.settings.gatewayProvisioning;
			});
		}
		this.scheduleTransportRestart();
	}

	/**
	 * Disconnects a list of interfaces, keeping failures non-fatal.
	 * @param {WebSocketClientInterface[]} list
	 * @returns {Promise<void>}
	 */
	async teardownIfaces(list) {
		for (const iface of list) {
			try {
				await iface.disconnect();
			} catch (error) {
				console.warn("[obsidian-rrcp] interface disconnect failed", error);
			}
		}
	}

	/**
	 * Persists a new working root and recreates the workspace there.
	 * @param {string} root
	 * @returns {Promise<void>}
	 */
	async applyRootFolder(root) {
		this.settings.rootFolder = root;
		if (this.storage) {
			await this.storage.update((doc) => {
				doc.rootFolder = root;
			});
		}
		await this.setupWorkspace();
	}

	/**
	 * Persists a new interface list and re-establishes the transport.
	 * @param {InterfaceSettings[]} interfaces
	 * @returns {Promise<void>}
	 */
	async applyInterfaces(interfaces) {
		this.settings.interfaces = interfaces;
		if (this.storage) {
			await this.storage.update((doc) => {
				doc.interfaces = interfaces;
			});
		}
		await this.disconnectTransport();
		await this.connectTransport();
	}

	/**
	 * Persists one interface URL edit. The transport restart is debounced,
	 * so typing does not dial half-written URLs.
	 * @param {number} index
	 * @param {string} url
	 * @returns {Promise<void>}
	 */
	async updateInterfaceUrl(index, url) {
		const next = this.settings.interfaces.map((entry, i) =>
			i === index ? { type: entry.type, url } : entry,
		);
		this.settings.interfaces = next;
		if (this.storage) {
			await this.storage.update((doc) => {
				doc.interfaces = next;
			});
		}
		this.scheduleTransportRestart();
	}

	/**
	 * Restarts the transport once URL edits settle.
	 * @returns {void}
	 */
	scheduleTransportRestart() {
		if (this.restartTimer !== null) window.clearTimeout(this.restartTimer);
		this.restartTimer = window.setTimeout(() => {
			this.restartTimer = null;
			void this.applyInterfaces(
				this.settings.interfaces.map((entry) => ({ ...entry })),
			);
		}, 2000);
	}

	/**
	 * Maps interface lifecycle events to the aggregate status bar state: the
	 * transport is online while any interface is connected.
	 * @param {WebSocketClientInterface} iface
	 * @returns {void}
	 */
	wireInterfaceEvents(iface) {
		iface.addEventListener("connected", () => {
			this.onlineIfaces.add(iface);
			this.setConnectionStatus("online");
		});
		iface.addEventListener("disconnected", () => {
			this.onlineIfaces.delete(iface);
			this.setConnectionStatus(
				this.onlineIfaces.size > 0 ? "online" : "connecting",
			);
		});
		iface.addEventListener("closed", () => {
			this.onlineIfaces.delete(iface);
			this.setConnectionStatus(
				this.onlineIfaces.size > 0 ? "online" : "offline",
			);
		});
	}

	/** @param {ConnectionState} state @returns {void} */
	setConnectionStatus(state) {
		this.statusEl?.setText(STATUS_LABELS[state] ?? STATUS_LABELS.offline);
	}
}

class RrcpSettingTab extends PluginSettingTab {
	/**
	 * @param {import('obsidian').App} app
	 * @param {RrcpPlugin} plugin
	 */
	constructor(app, plugin) {
		super(app, plugin);
		this.plugin = plugin;
	}

	display() {
		const { containerEl } = this;
		containerEl.empty();
		containerEl.createEl("h2", { text: "Reticulum RRCP settings" });
		this.displayInterfacesSection(containerEl);
		this.displayIdentitySection(containerEl);
		containerEl.createEl("h3", { text: "Sync" });
		new Setting(containerEl)
			.setName("Sync peer destination hash")
			.setDesc(
				"Transport destination hash (32 hex) of the rrcpd daemon on the gateway.",
			)
			.addText((text) =>
				text
					.setPlaceholder("00000000000000000000000000000000")
					.setValue(this.plugin.settings.peerHash)
					.onChange(async (value) => {
						await this.plugin.applyPeerHash(value.trim());
					}),
			);
		new Setting(containerEl)
			.setName("Grants for the gateway")
			.setDesc(
				"Copies the provisioning bundle — device trust root and share grants — for the gateway operator.",
			)
			.addButton((button) =>
				button.setButtonText("Copy grants").onClick(async () => {
					await this.plugin.copyGatewayGrants();
				}),
			);
		new Setting(containerEl)
			.setName("Gateway provisioning")
			.setDesc(
				"Paste the gateway operator's bundle — trust root and read grants for the delivery areas.",
			)
			.addTextArea((textarea) =>
				textarea
					.setPlaceholder(
						"peer=…\nowner=…\npublic_key=…\nsalt=…\n[share:gateway-books]\nread=…",
					)
					.setValue(this.plugin.settings.gatewayProvisioning)
					.onChange(async (value) => {
						await this.plugin.applyGatewayProvisioning(value);
					}),
			);
		containerEl.createEl("h3", { text: "Workspace" });
		new Setting(containerEl)
			.setName("Working folder")
			.setDesc("Vault folder that holds the RRCP spool and read-later notes.")
			.addText((text) =>
				text
					.setPlaceholder(DEFAULT_ROOT)
					.setValue(this.plugin.settings.rootFolder)
					.onChange(async (value) => {
						await this.plugin.applyRootFolder(value);
					}),
			);
	}

	/**
	 * The interface list. A node dials every interface; the engine routes
	 * packets over all of them (proposal §3.1).
	 * @param {HTMLElement} containerEl
	 * @returns {void}
	 */
	displayInterfacesSection(containerEl) {
		containerEl.createEl("h3", { text: "Interfaces" });
		this.plugin.settings.interfaces.forEach((entry, index) => {
			const setting = new Setting(containerEl).setName(
				`Interface ${index + 1}`,
			);
			setting.descEl.setText(`${entry.type} interface`);
			setting.addText((text) =>
				text
					.setPlaceholder(DEFAULT_GATEWAY_URL)
					.setValue(entry.url)
					.onChange(async (value) => {
						await this.plugin.updateInterfaceUrl(index, value);
					}),
			);
			setting.addButton((button) =>
				button.setButtonText("Remove").onClick(async () => {
					await this.plugin.applyInterfaces(
						this.plugin.settings.interfaces.filter((_, i) => i !== index),
					);
					this.display();
				}),
			);
		});
		new Setting(containerEl)
			.setName("Add interface")
			.setDesc("Dial another Reticulum WebSocket server.")
			.addButton((button) =>
				button.setButtonText("Add WebSocket").onClick(async () => {
					await this.plugin.applyInterfaces([
						...this.plugin.settings.interfaces,
						{ type: "websocket", url: "" },
					]);
					this.display();
				}),
			);
	}

	/**
	 * The node hash is the target of Dacar capability grants. The gateway
	 * operator needs it to authorize this device for spool delivery (proposal
	 * §3.1, rrcp SPEC §5).
	 * @param {HTMLElement} containerEl
	 * @returns {void}
	 */
	displayIdentitySection(containerEl) {
		containerEl.createEl("h3", { text: "Identity" });
		if (!this.plugin.identity) {
			containerEl.createEl("p", {
				text: this.plugin.identityFailed
					? "Identity provisioning failed. Restart Obsidian to retry."
					: "Provisioning identity…",
			});
			if (!this.plugin.identityFailed) {
				void this.plugin.ensureIdentity().then(() => {
					if (containerEl.isShown()) {
						this.display();
					}
				});
			}
			return;
		}
		const identity = this.plugin.identity;
		const rows = [
			{
				label: "Node hash",
				desc: "Target of Dacar capability grants. Give this to the gateway operator.",
				value: toHex(identity.identityHash),
			},
			{
				label: "Public key",
				desc: "Full public key of this identity, for announce verification.",
				value: toHex(identity.publicKey),
			},
		];
		for (const row of rows) {
			const setting = new Setting(containerEl).setName(row.label);
			setting.descEl.createEl("code", { text: row.value });
			setting.descEl.appendText(` — ${row.desc}`);
			setting.addButton((button) =>
				button.setButtonText("Copy").onClick(async () => {
					await navigator.clipboard.writeText(row.value);
					new Notice(`${row.label} copied`);
				}),
			);
		}
	}
}
