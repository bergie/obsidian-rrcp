# Reticulum RRCP for Obsidian

This document describes the Reticulum RRCP plugin for Obsidian. Read it to install, configure, and develop the plugin.

The plugin connects Obsidian to the [Reticulum](https://reticulum.network) network. RRCP ([Reticulum-to-Reticulum Copy](https://github.com/bergie/rrcp)) is a protocol for spool-based transfer and folder sync on Reticulum. The plugin runs an RRCP client inside Obsidian. A gateway on the network side runs the same protocol, for example [volvelle-gateway](https://github.com/bergie/volvelle-gateway).

Terms in this document:

- vault: the folder of notes that Obsidian opens
- share: a vault folder that RRCP synchronizes with a remote peer
- spool: the folder that holds fetch jobs and their results
- gateway: a service that runs RRCP on the network side

## Features

The plugin gives Obsidian these functions:

- Folder sync. The plugin synchronizes shares between the vault and a gateway with the [file-sync profile](https://github.com/bergie/rrcp/blob/main/profiles/file-sync.md) of RRCP.
- Fetch spool. When you click an external link, the plugin looks for a cached copy. If no copy exists, the plugin writes a fetch job to the spool. A gateway fetches the page later and returns Markdown.

The plugin never edits note text. All state goes to sidecar files in the vault.

## Requirements

- Obsidian 1.4.0 or later.
- A reachable RRCP gateway. The protocol core is specified in [SPEC.md](https://github.com/bergie/rrcp/blob/main/SPEC.md).

## Installation

Install the plugin from a release download or a CI artifact.

1. Get the files `main.js`, `manifest.json`, and `styles.css`.
2. Put the files in the folder `.obsidian/plugins/obsidian-rrcp/` in your vault.
3. Restart Obsidian.
4. Open Settings, then Community plugins. Turn on Reticulum RRCP.
5. Open the plugin settings. Enter the URL of the WebSocket server of your gateway.

## Development

The source lives in `src/`. esbuild bundles `src/main.js` to `main.js`. The bundle keeps `obsidian` and `electron` as externals. Run the targets with `make`:

- `make` builds the plugin bundle
- `make check` runs the type check
- `make test` runs the smoketests
- `make lint` runs Biome

Development needs Node 22 or later.

## Scope

`docs/proposal_obsidian_rrcp.md` is the work document. It defines the phases of this plugin.

## License

EUPL-1.2.
