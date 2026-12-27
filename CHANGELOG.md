# Changelog

## [Unreleased]

- Initial plugin skeleton with a settings tab, project scaffolding, and documentation.
- RNS storage adapter that persists the Reticulum engine state in the plugin data document.
- Reticulum WebSocket transport with a leaf-node identity, default gateway `wss://cloud.lille-oe.de`, and a status bar connection indicator.
- Identity provisioning at plugin load, with the node hash and public key shown and copyable in the settings tab for Dacar capability grants.
- Vault filesystem adapter implementing the RRCP FS contract over the vault, with every path kept inside the working root.
- RRCP workspace init in the vault: fetch spool routes, the envelope spool, the URL cache folder, and the read-later drop folder. The working folder is configurable.
