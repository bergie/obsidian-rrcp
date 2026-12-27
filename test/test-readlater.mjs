// Smoketest: content-sync batches apply into the local content store, and
// the read-later materializer turns pooled articles into notes with
// frontmatter, once per url hash.
import assert from "node:assert/strict";
import { sha256Hex } from "@reticulum/rrcp";
import { UrlCache } from "../src/cache.js";
import { VaultFs } from "../src/fs.js";
import { ReadLater } from "../src/readlater.js";
import { ContentStore, parseContentBatch } from "../src/rrcp-sync.js";
import { RrcpWorkspace } from "../src/workspace.js";
import { MockAdapter } from "./helpers/mock-adapter.mjs";

const adapter = new MockAdapter();
const fs = new VaultFs(adapter, "RRCP");
await new RrcpWorkspace(fs).init();

const ENC = new TextEncoder();
const HASH_A = "046a4934057f51cf";
const HASH_B = "0dbc332b004e7abd";

// Build a batch stream per the §4.1 framing: `#! kind len fields sha256`
// header line, the payload bytes, then the refs manifest.
function block(kind, fields, payload) {
	const sha = sha256Hex(payload);
	const args = Object.entries(fields)
		.map(([key, value]) => `${key}=${value}`)
		.join(" ");
	return `#! ${kind} ${payload.length} ${args} sha256=${sha}\n${new TextDecoder().decode(payload)}`;
}

const articleBody = [
	"# Noflo at twenty",
	"",
	"Flow-based programming turned twenty this year.",
].join("\n");
const batchText = [
	block("article", { url_hash: HASH_A, rev: "1" }, ENC.encode(articleBody)),
	block(
		"article",
		{ url_hash: HASH_B, rev: "3" },
		ENC.encode("# Second\nbody"),
	),
	`refs=feed-a:${HASH_A}`,
	"",
].join("\n");

// The batch parses and applies into the content store.
const parsed = parseContentBatch(ENC.encode(batchText));
assert.equal(parsed.blocks.length, 2);
assert.equal(parsed.blocks[0].kind, "article");
assert.equal(parsed.refs.length, 1);
const store = new ContentStore("content", { fs });
const stats = await store.applyBatch(ENC.encode(batchText));
assert.equal(stats.articles, 2);
assert.ok(
	await adapter.exists(`RRCP/content/web/${HASH_A}/body.md`),
	"article body pooled",
);

// The materializer turns pooled articles into read-later notes.
const cache = new UrlCache(fs);
await cache.upsert(HASH_A, "https://example.com/a");
const readLater = new ReadLater(fs, cache);
const first = await readLater.materializeAll();
assert.equal(first.materialized.length, 2, "both articles materialized");

const noteText = new TextDecoder().decode(
	await fs.readFile("read-later/new/Noflo at twenty.md"),
);
assert.ok(noteText.startsWith("---\n"), "note has frontmatter");
assert.ok(
	noteText.includes("source: https://example.com/a"),
	"cache-resolved source",
);
assert.ok(
	noteText.includes("url_hash: 046a4934057f51cf"),
	"hash in frontmatter",
);
assert.ok(noteText.includes("rev: 1"), "pool revision in frontmatter");
assert.ok(
	noteText.includes("Flow-based programming turned twenty"),
	"body kept",
);
assert.ok(
	await adapter.exists("RRCP/read-later/new/Second.md"),
	"title-derived name for the second note",
);

// The ledger prevents re-materialization.
const second = await readLater.materializeAll();
assert.equal(second.materialized.length, 0, "nothing new");
assert.equal(second.skipped, 2, "both already in the ledger");

// A pool object with no body is skipped without crashing the pass.
await fs.mkdir(`content/web/${"c".repeat(16)}`, { recursive: true });
await fs.writeFile(
	`content/web/${"c".repeat(16)}/meta.ndb`,
	ENC.encode("rev=1\n"),
);
const third = await readLater.materializeAll();
assert.equal(third.skipped, 3, "body-less pool object skipped");
assert.equal(third.materialized.length, 0);

console.log("test-readlater: ok");
