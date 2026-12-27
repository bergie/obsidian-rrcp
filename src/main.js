/**
 * Reticulum RRCP sync and spooler plugin for Obsidian.
 * Scope and phases: docs/proposal_obsidian_rrcp.md
 * SPDX-License-Identifier: EUPL-1.2
 */

import { Identity, Reticulum } from "@reticulum/core";
import { WebSocketClientInterface } from "@reticulum/core/src/interfaces/websocket.js";
import { Notice, Plugin, PluginSettingTab, Setting } from "obsidian";
import { RnsStorageAdapter } from "./storage.js";

/**
 * @typedef {object} RrcpSettings
 * @property {string} serverUrl - Reticulum WebSocket server URL.
 */

/** @type {RrcpSettings} */
const DEFAULT_SETTINGS = {
	serverUrl: "wss://cloud.lille-oe.de",
};

/** @typedef {"off"|"connecting"|"online"|"offline"} ConnectionState */

/** @type {Record<ConnectionState, string>} */
const STATUS_LABELS = {
	off: "RRCP: off",
	connecting: "RRCP: connecting",
	online: "RRCP: online",
	offline: "RRCP: offline",
};

export default class RrcpPlugin extends Plugin {
	/** @type {RrcpSettings} */
	settings = { ...DEFAULT_SETTINGS };

	/** @type {RnsStorageAdapter|null} */
	storage = null;

	/** @type {Reticulum|null} */
	rns = null;

	/** @type {WebSocketClientInterface|null} */
	iface = null;

	/** @type {HTMLElement|null} */
	statusEl = null;

	async onload() {
		const data = await this.loadData();
		if (typeof data?.serverUrl === "string") {
			this.settings.serverUrl = data.serverUrl;
		}
		this.storage = new RnsStorageAdapter(this);
		this.statusEl = this.addStatusBarItem();
		this.setConnectionStatus("off");
		this.addSettingTab(new RrcpSettingTab(this.app, this));
		if (this.settings.serverUrl) {
			await this.connectTransport();
		}
	}

	onunload() {
		// Obsidian does not await unload. disconnectTransport stops the
		// reconnect loop and closes the socket before the engine is dropped.
		void this.disconnectTransport();
	}

	// TODO Phase 2: vault FS adapter for @reticulum/rrcp, spool/ init, queue listener (proposal §3.2)
	// TODO Phase 3: external link interception, var/cache/url.tsv lookup, fetch job spooling (proposal §3.4)
	// TODO Phase 4: file-sync folder shares via the file-sync profile (proposal §3.3)
	// TODO Later: Obsidian desktop runs in Electron with Node available —
	// evaluate the TCP and other transports from @reticulum/node as alternatives
	// to the WebSocket interface.

	/**
	 * Starts the Reticulum engine and the WebSocket transport. The engine owns
	 * the leaf-node identity (provisioned on first run and persisted through
	 * the storage adapter) and the client interface (proposal §3.1).
	 * @returns {Promise<void>}
	 */
	async connectTransport() {
		if (this.rns || !this.settings.serverUrl || !this.storage) return;
		this.setConnectionStatus("connecting");
		try {
			const identity = await Identity.loadOrGenerate(this.storage);
			identity.setAppData("Obsidian RRCP");
			const rns = new Reticulum({ storageAdapter: this.storage });
			this.rns = rns;
			const iface = new WebSocketClientInterface({
				url: this.settings.serverUrl,
			});
			this.wireInterfaceEvents(iface);
			await iface.connect();
			if (this.rns !== rns) {
				// The transport was restarted or unloaded mid-connect.
				await iface.disconnect();
				return;
			}
			this.iface = iface;
			rns.addInterface(iface, true);
		} catch (error) {
			new Notice("RRCP: could not reach the Reticulum server");
			console.error("[obsidian-rrcp] transport connect failed", error);
			await this.disconnectTransport();
		}
	}

	/**
	 * Stops the transport and the engine, in that order.
	 * @returns {Promise<void>}
	 */
	async disconnectTransport() {
		if (this.iface) {
			const iface = this.iface;
			this.iface = null;
			try {
				await iface.disconnect();
			} catch (error) {
				console.warn("[obsidian-rrcp] interface disconnect failed", error);
			}
		}
		if (this.rns) {
			const rns = this.rns;
			this.rns = null;
			try {
				await rns.stop();
			} catch (error) {
				console.warn("[obsidian-rrcp] engine stop failed", error);
			}
		}
		this.setConnectionStatus(this.settings.serverUrl ? "offline" : "off");
	}

	/**
	 * Persists a new server URL and re-establishes the transport.
	 * @param {string} url
	 * @returns {Promise<void>}
	 */
	async applyServerUrl(url) {
		this.settings.serverUrl = url;
		if (this.storage) {
			await this.storage.update((doc) => {
				doc.serverUrl = url;
			});
		}
		await this.disconnectTransport();
		if (url) {
			await this.connectTransport();
		}
	}

	/**
	 * Maps interface lifecycle events to status bar states.
	 * @param {WebSocketClientInterface} iface
	 * @returns {void}
	 */
	wireInterfaceEvents(iface) {
		iface.addEventListener("connected", () => {
			this.setConnectionStatus("online");
		});
		iface.addEventListener("disconnected", () => {
			this.setConnectionStatus("connecting");
		});
		iface.addEventListener("closed", () => {
			this.setConnectionStatus("offline");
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
		new Setting(containerEl)
			.setName("Reticulum WebSocket server URL")
			.setDesc("WebSocket interface of the RRCP gateway to connect to.")
			.addText((text) =>
				text
					.setPlaceholder(DEFAULT_SETTINGS.serverUrl)
					.setValue(this.plugin.settings.serverUrl)
					.onChange(async (value) => {
						await this.plugin.applyServerUrl(value);
					}),
			);
	}
}
