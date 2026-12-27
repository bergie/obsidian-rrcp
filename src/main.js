/**
 * Reticulum RRCP sync and spooler plugin for Obsidian.
 * Scope and phases: docs/proposal_obsidian_rrcp.md
 */
import { Plugin, PluginSettingTab, Setting } from "obsidian";

/**
 * @typedef {object} RrcpSettings
 * @property {string} serverUrl - Reticulum WebSocket server URL.
 */

/** @type {RrcpSettings} */
const DEFAULT_SETTINGS = {
	serverUrl: "",
};

export default class RrcpPlugin extends Plugin {
	/** @type {RrcpSettings} */
	settings = { ...DEFAULT_SETTINGS };

	async onload() {
		Object.assign(this.settings, await this.loadData());
		this.addSettingTab(new RrcpSettingTab(this.app, this));
	}

	onunload() {}

	// TODO Phase 1: Reticulum WebSocket connectivity via @reticulum/core, status bar indicator (proposal §3.1)
	// TODO Phase 2: vault FS adapter for @reticulum/rrcp, spool/ init, queue listener (proposal §3.2)
	// TODO Phase 3: external link interception, var/cache/url.tsv lookup, fetch job spooling (proposal §3.4)
	// TODO Phase 4: file-sync folder shares via the file-sync profile (proposal §3.3)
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
			.addText((text) =>
				text
					.setPlaceholder("wss://example.net/if")
					.setValue(this.plugin.settings.serverUrl)
					.onChange(async (value) => {
						this.plugin.settings.serverUrl = value;
						await this.plugin.saveData(this.plugin.settings);
					}),
			);
	}
}
