// Smoketest: VaultFs implements the RRCP FS contract over the Obsidian data
// adapter, keeps every path inside the working root, and follows node
// semantics for stat/unlink.
import assert from "node:assert/strict";
import { VaultFs } from "../src/fs.js";
import { MockAdapter } from "./helpers/mock-adapter.mjs";

const adapter = new MockAdapter();
const fs = new VaultFs(adapter, "RRCP");

// Root scoping: adapter-relative paths land under the root in the vault.
await fs.mkdir("a/b", { recursive: true });
await fs.writeFile("a/b/file.txt", new Uint8Array([1, 2, 3]));
assert.ok(await adapter.exists("RRCP/a/b/file.txt"), "writes land under root");
assert.deepEqual(await fs.readFile("a/b/file.txt"), new Uint8Array([1, 2, 3]));

// readdir lists direct children, files and folders, sorted.
await fs.writeFile("a/zz.txt", new Uint8Array([9]));
assert.deepEqual(await fs.readdir("a"), ["b", "zz.txt"]);

// appendFile adds bytes to an existing file.
await fs.appendFile("a/b/file.txt", new Uint8Array([4]));
assert.deepEqual(
	await fs.readFile("a/b/file.txt"),
	new Uint8Array([1, 2, 3, 4]),
);

// stat follows node semantics: folders, files, and ENOENT for missing.
const folderStat = await fs.stat("a/b");
assert.equal(folderStat.isDirectory(), true);
const fileStat = await fs.stat("a/b/file.txt");
assert.equal(fileStat.isDirectory(), false);
assert.equal(fileStat.size, 4);
assert.ok(fileStat.mtimeMs > 0);
await assert.rejects(
	() => fs.stat("a/b/missing"),
	(error) => error.code === "ENOENT",
);

// unlink removes files only.
await fs.unlink("a/zz.txt");
assert.ok(!(await adapter.exists("RRCP/a/zz.txt")));
await assert.rejects(
	() => fs.unlink("a/b"),
	(error) => error.code === "EISDIR",
);
await assert.rejects(
	() => fs.unlink("a/zz.txt"),
	(error) => error.code === "ENOENT",
);

// rename moves content within the root.
await fs.rename("a/b/file.txt", "a/moved.txt");
assert.ok(await adapter.exists("RRCP/a/moved.txt"));
assert.ok(!(await adapter.exists("RRCP/a/b/file.txt")));
assert.deepEqual(
	await fs.readFile("a/moved.txt"),
	new Uint8Array([1, 2, 3, 4]),
);

// mkdir without recursive refuses to create parents implicitly.
await assert.rejects(() => fs.mkdir("x/y/z"));

// readFile normalizes a missing path to an ENOENT-coded error.
await assert.rejects(
	() => fs.readFile("a/b/missing"),
	(error) => error.code === "ENOENT",
);

// Path safety: escapes, absolutes, dot segments, and backslashes all fail.
for (const bad of [
	"../escape",
	"/absolute",
	"a/../../outside",
	"./dot",
	"a//double",
	"a\\win",
	"",
]) {
	await assert.rejects(
		() => fs.writeFile(bad, new Uint8Array([1])),
		/invalid path/,
		`rejects ${JSON.stringify(bad)}`,
	);
}

console.log("test-fs: ok");
