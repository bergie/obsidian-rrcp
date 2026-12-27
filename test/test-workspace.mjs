// Smoketest: the RRCP workspace creates the gateway-exchange tree and a
// usable envelope spool inside the vault, and init is idempotent.
import assert from "node:assert/strict";
import { VaultFs } from "../src/fs.js";
import {
	DEFAULT_ROOT,
	RrcpWorkspace,
	WORKSPACE_PATHS,
} from "../src/workspace.js";
import { MockAdapter } from "./helpers/mock-adapter.mjs";

const adapter = new MockAdapter();
const fs = new VaultFs(adapter, DEFAULT_ROOT);
const workspace = new RrcpWorkspace(fs);

await workspace.init();

// The whole tree exists in the vault under the working root.
for (const path of Object.values(WORKSPACE_PATHS)) {
	assert.ok(await adapter.exists(`RRCP/${path}`), `created ${path}`);
}
// The spool keeps its own tree under rrcp-spool/ (tx queue at minimum).
assert.ok(
	await adapter.exists(`RRCP/${WORKSPACE_PATHS.rrcpSpool}/tx`),
	"spool tx queue",
);

// A second init does not throw and does not duplicate anything.
await workspace.init();
assert.deepEqual(await fs.readdir(WORKSPACE_PATHS.spoolOutFetch), []);

// The spool is usable through the vault adapter: no queued jobs, and the
// seen-marker contract works.
assert.deepEqual(await workspace.spool.jobs("tx"), []);
const marker = "ab".repeat(32);
await workspace.spool.markSeen(marker);
assert.ok(await workspace.spool.hasSeen(marker));
await workspace.spool.pruneSeen(1, 0);
assert.ok(!(await workspace.spool.hasSeen(marker)));

console.log("test-workspace: ok");
