// Smoketest: the fetch queue writes gateway-drainable reader/fetch jobs and
// processes reader/fetch-status completions into the URL cache.
import assert from "node:assert/strict";
import { FetchQueue } from "../src/fetchqueue.js";
import { VaultFs } from "../src/fs.js";
import { parseMsgFile } from "../src/msgfile.js";
import { RrcpWorkspace } from "../src/workspace.js";
import { MockAdapter } from "./helpers/mock-adapter.mjs";

const adapter = new MockAdapter();
const fs = new VaultFs(adapter, "RRCP");
// Production runs workspace init before the queue touches the routes.
await new RrcpWorkspace(fs).init();
let idCounter = 0;
const queue = new FetchQueue(fs, {
	randomId: () => (++idCounter).toString(16).padStart(16, "0"),
});

// First job takes sequence 00000001 and lands as a parseable message.
const first = await queue.enqueueFetch(
	"https://bergie.iki.fi/blog/noflo-20-prep/",
);
assert.equal(first.seq, "00000001");
assert.equal(first.id, "0000000000000001");
const jobPath = "spool/out/fetch/00000001.msg";
const jobBytes = await fs.readFile(jobPath);
const parsed = parseMsgFile(jobBytes, jobPath);
assert.ok(parsed.ok);
assert.deepEqual(parsed.value.headers, {
	schema: "reader/fetch",
	id: "0000000000000001",
});
assert.deepEqual(parsed.value.body, {
	url: "https://bergie.iki.fi/blog/noflo-20-prep/",
	kind: "article",
});

// No staging residue: no dotfile temp files remain (the .seq counter is
// expected state).
assert.deepEqual(
	(await fs.readdir("spool/out/fetch")).filter((name) => name.endsWith(".tmp")),
	[],
);

// The .seq counter holds the last used sequence (gateway Publish
// convention) and the next job takes sequence 00000002.
assert.equal(
	new TextDecoder().decode(await fs.readFile("spool/out/fetch/.seq")).trim(),
	"00000001",
);
const second = await queue.enqueueFetch("gemini://caps.example/x", "article");
assert.equal(second.seq, "00000002");

// A stale .seq that collides with a pending file still skips ahead.
await fs.writeFile(
	"spool/out/fetch/.seq",
	new TextEncoder().encode("00000002\n"),
);
const third = await queue.enqueueFetch("https://example.com/c");
assert.equal(third.seq, "00000003");

// The route fills at 32 pending jobs (docs/utility.md §7.6).
for (let i = 4; i <= 32; i++) {
	await queue.enqueueFetch(`https://example.com/${i}`);
}
await assert.rejects(
	() => queue.enqueueFetch("https://example.com/33"),
	/route is full/,
);

// Drain the gateway's real completion sample: cached, file removed.
await fs.writeFile(
	"spool/in/fetch/00000001.msg",
	new TextEncoder().encode(
		[
			"schema: reader/fetch-status",
			"id: 00000001id",
			"",
			"seq: 00000001",
			"url_hash: 046a4934057f51cf",
			"url: https://example.com/a",
			"state: DONE",
			"rev: 1",
			"--end--",
			"",
		].join("\n"),
	),
);
const drained = await queue.drainCompletions();
assert.equal(drained.skipped, 0);
assert.equal(drained.processed.length, 1);
assert.deepEqual(drained.processed[0], {
	seq: "00000001",
	urlHash: "046a4934057f51cf",
	url: "https://example.com/a",
	state: "DONE",
	rev: "1",
	reason: "",
});
assert.equal(
	await queue.cache.lookup("046a4934057f51cf"),
	"https://example.com/a",
);
assert.ok(!(await adapter.exists("RRCP/spool/in/fetch/00000001.msg")));

// A NEEDS_BROWSER completion is processed but not cached.
await fs.writeFile(
	"spool/in/fetch/00000002.msg",
	new TextEncoder().encode(
		[
			"schema: reader/fetch-status",
			"id: x2",
			"",
			"seq: 00000002",
			"url_hash: 0dbc332b004e7abd",
			"url: https://bergie.iki.fi/blog/noflo-20-prep/",
			"state: NEEDS_BROWSER",
			"reason: paywall suspected",
			"--end--",
			"",
		].join("\n"),
	),
);
const drained2 = await queue.drainCompletions();
assert.equal(drained2.processed[0].state, "NEEDS_BROWSER");
assert.equal(drained2.processed[0].reason, "paywall suspected");
assert.equal(await queue.cache.lookup("0dbc332b004e7abd"), null);

// A malformed record stays on disk and counts as skipped.
await fs.writeFile(
	"spool/in/fetch/00000003.msg",
	new TextEncoder().encode("schema: reader/fetch-status\nno terminator\n"),
);
const drained3 = await queue.drainCompletions();
assert.equal(drained3.skipped, 1);
assert.equal(drained3.processed.length, 0);
assert.ok(await adapter.exists("RRCP/spool/in/fetch/00000003.msg"));

// An empty inbound route drains to nothing.
await fs.unlink("spool/in/fetch/00000003.msg");
const drained4 = await queue.drainCompletions();
assert.deepEqual(drained4, { processed: [], skipped: 0 });

// Pending-job dedup keys on the canonical hash.
const pending = await queue.pendingHashes();
assert.equal(pending.size, 32, "all pending jobs hash");
assert.ok(
	pending.has("0dbc332b004e7abd"),
	"the queued bergie blog URL resolves to its canonical hash",
);

// Fresh queue: dedup against pending and cached URLs.
const adapter2 = new MockAdapter();
const fs2 = new VaultFs(adapter2, "RRCP");
await new RrcpWorkspace(fs2).init();
let idCounter2 = 0;
const fresh = new FetchQueue(fs2, {
	randomId: () => (++idCounter2).toString(16).padStart(16, "0"),
});

// Miss: the first click enqueues one job.
const tapped = "https://example.com/article?utm_source=feed";
assert.equal(await fresh.queueOnMiss(tapped), "queued");
assert.equal(
	(await fs2.readdir("spool/out/fetch")).filter((n) => n.endsWith(".msg"))
		.length,
	1,
);

// The same URL with different tracking parameters is still pending.
assert.equal(
	await fresh.queueOnMiss("https://example.com/article?fbclid=z"),
	"pending",
);
assert.equal(await fresh.queueOnMiss(tapped), "pending");
assert.equal(
	(await fs2.readdir("spool/out/fetch")).filter((n) => n.endsWith(".msg"))
		.length,
	1,
	"no duplicate job",
);

// A cache hit never queues.
await fresh.cache.upsert(
	"0dbc332b004e7abd",
	"https://bergie.iki.fi/blog/noflo-20-prep/",
);
assert.equal(
	await fresh.queueOnMiss("https://bergie.iki.fi/blog/noflo-20-prep/"),
	"cached",
);

console.log("test-fetchqueue: ok");
