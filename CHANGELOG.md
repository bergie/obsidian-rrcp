# Changelog

## [Unreleased]

- Initial plugin skeleton with a settings tab, project scaffolding, and documentation.
- RNS storage adapter that persists the Reticulum engine state in the plugin data document.
- Reticulum WebSocket transport with a leaf-node identity, default gateway `wss://cloud.lille-oe.de`, and a status bar connection indicator.
- Identity provisioning at plugin load, with the node hash and public key shown and copyable in the settings tab for Dacar capability grants.
