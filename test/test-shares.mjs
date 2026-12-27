// Smoketest: the file-sync mounts maintain versioned indexes over the vault
// filesystem, persist them across restarts without re-versioning, and
// tombstone deletions.
import assert from "node:assert/strict";
import { VaultFs } from "../src/fs.js";
import { parseManifest } from "../src/rrcp-sync.js";
import { MOUNTS, SyncMounts } from "../src/shares.js";
import { RrcpWorkspace } from "../src/workspace.js";
import { MockAdapter } from "./helpers/mock-adapter.mjs";

const adapter = new MockAdapter();
const fs = new VaultFs(adapter, "RRCP");
await new RrcpWorkspace(fs).init();

const mounts = new SyncMounts(fs, "abc123");
await mounts.load();
assert.equal(mounts.mounts.length, MOUNTS.length, "every mount booted");

// Files written into a route share are versioned on scan.
await fs.writeFile(
	"spool/out/fetch/00000001.msg",
	new TextEncoder().encode("job"),
);
await fs.writeFile(
	"spool/in/fetch/00000001.msg",
	new TextEncoder().encode("status"),
);
await mounts.scanRoutes();

const out = mounts.mounts.find((mount) => mount.share === "fetch-out");
const manifest = parseManifest(out.engine.manifestPayload());
assert.equal(manifest.length, 1, "one indexed file");
assert.equal(manifest[0].path, "00000001.msg");
assert.ok(manifest[0].sha256.length === 64, "content hashed");
assert.equal(manifest[0].deleted, false);
const version = JSON.stringify(manifest[0].ver);

// Restart: the persisted index reloads, and a rescan does not re-version.
const restarted = new SyncMounts(fs, "abc123");
await restarted.load();
await restarted.scanRoutes();
const out2 = restarted.mounts.find((mount) => mount.share === "fetch-out");
const manifest2 = parseManifest(out2.engine.manifestPayload());
assert.equal(
	JSON.stringify(manifest2[0].ver),
	version,
	"version stable across restart",
);

// Deletion tombstones the entry instead of dropping it.
await fs.unlink("spool/out/fetch/00000001.msg");
await restarted.scanRoutes();
const manifest3 = parseManifest(out2.engine.manifestPayload());
assert.equal(manifest3.length, 1, "tombstone kept");
assert.equal(manifest3[0].deleted, true);

// Files above the share's scanner limit are skipped.
const big = new Uint8Array(70000).fill(65);
await fs.writeFile("spool/out/fetch/00000002.msg", big);
await restarted.scanRoutes();
const manifest4 = parseManifest(out2.engine.manifestPayload());
assert.ok(
	!manifest4.some((entry) => entry.path === "00000002.msg"),
	"oversized file skipped",
);

// Route and area scans split by mount class.
const areaMount = restarted.mounts.find(
	(mount) => mount.share === "gateway-books",
);
assert.equal(areaMount.route, false);
await fs.writeFile("books/sample.md", new TextEncoder().encode("hello"));
await restarted.scanAreas();
const areaManifest = parseManifest(areaMount.engine.manifestPayload());
assert.equal(areaManifest.length, 1);
assert.equal(areaManifest[0].path, "sample.md");
await restarted.scanRoutes();
const routeManifest = parseManifest(out2.engine.manifestPayload());
assert.ok(
	!routeManifest.some((entry) => entry.path === "../books/sample.md"),
	"roots are isolated",
);

console.log("test-shares: ok");
