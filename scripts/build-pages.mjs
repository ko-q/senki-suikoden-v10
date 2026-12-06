import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { buildSite, siteAssetBase, verifySite } from "./site-package.mjs";

const defaultRepository = fileURLToPath(new URL("../", import.meta.url));
const publicPaths = ["index.html", "src", "styles", "assets"];
const historyLimit = 2;

function git(repository, args, options = {}) {
  return execFileSync("git", args, { cwd: repository, encoding: "utf8", ...options });
}

// cat-file returns Git blob bytes unchanged on Windows and Linux. The size is
// read from ls-tree so a binary asset containing newlines is never split.
function readSourceFiles(repository, commit) {
  const listing = git(repository, ["ls-tree", "-rlz", commit, "--", ...publicPaths]);
  const entries = listing.split("\0").filter(Boolean).map(line => {
    const match = /^(?:100644|100755) blob ([a-f0-9]+) +(\d+)\t(.+)$/u.exec(line);
    assert.ok(match, "PAGES_INVALID_TREE_ENTRY");
    const [, oid, size, name] = match;
    assert.ok(!name.includes("\\") && !name.includes(":") &&
      !name.split("/").some(part => ["", ".", "..", ".git"].includes(part)), "PAGES_UNSAFE_PATH");
    return { oid, size: Number(size), name };
  });
  assert.ok(entries.length > 0, "PAGES_EMPTY_SOURCE_TREE");
  const packed = git(repository, ["cat-file", "--batch"], {
    encoding: null,
    input: Buffer.from(entries.map(entry => entry.oid).join("\n") + "\n"),
    maxBuffer: entries.reduce((total, entry) => total + entry.size + 128, 1024)
  });
  const files = new Map();
  let offset = 0;
  for (const { oid, size, name } of entries) {
    const headerEnd = packed.indexOf(10, offset);
    assert.equal(packed.toString("ascii", offset, headerEnd), `${oid} blob ${size}`, "PAGES_GIT_BLOB_HEADER");
    offset = headerEnd + 1;
    files.set(name, packed.subarray(offset, offset + size));
    offset += size;
    assert.equal(packed[offset++], 10, "PAGES_GIT_BLOB_SIZE");
  }
  assert.equal(offset, packed.length, "PAGES_GIT_BATCH_SIZE");
  return files;
}

async function assetBaseFromFiles(files) {
  const source = files.get("src/config/version.js")?.toString("utf8") ?? "";
  const version = /^export const GAME_VERSION\s*=\s*["']([0-9][a-zA-Z0-9.-]*)["'];?/m.exec(source)?.[1];
  assert.ok(version, "PAGES_MISSING_GAME_VERSION");
  return siteAssetBase(version, files.keys(), name => files.get(name));
}

async function writeSourceFiles(root, files) {
  const directories = new Set([...files.keys()].map(name => path.join(root, path.dirname(name))));
  for (const directory of directories) await mkdir(directory, { recursive: true });
  for (const [name, bytes] of files) await writeFile(path.join(root, name), bytes, { flag: "wx" });
}

async function buildCurrent(outputRoot, repository, commit) {
  const files = readSourceFiles(repository, commit);
  const sourceRoot = await mkdtemp(path.join(tmpdir(), "senki-pages-"));
  try {
    await writeSourceFiles(sourceRoot, files);
    const manifest = await buildSite(outputRoot, { sourceRoot });
    assert.equal(manifest.assetBase, await assetBaseFromFiles(files), "PAGES_CURRENT_SOURCE_MISMATCH");
    return manifest;
  } finally {
    await rm(sourceRoot, { recursive: true, force: true });
  }
}

export async function buildPages(outputRoot, { repositoryRoot = defaultRepository, historyRef = "HEAD" } = {}) {
  const head = git(repositoryRoot, ["rev-parse", "--verify", "--end-of-options", `${historyRef}^{commit}`]).trim();
  const manifest = await buildCurrent(outputRoot, repositoryRoot, head);
  const history = git(repositoryRoot, ["rev-list", "--first-parent", head, "--", ...publicPaths]);
  const retainedBuilds = [];
  const seen = new Set([manifest.assetBase]);
  for (const commit of history.trim().split("\n").filter(Boolean)) {
    if (commit === head) continue;
    const files = readSourceFiles(repositoryRoot, commit);
    const assetBase = await assetBaseFromFiles(files);
    if (seen.has(assetBase)) continue;
    seen.add(assetBase);
    files.delete("index.html");
    await writeSourceFiles(path.join(outputRoot, assetBase), files);
    for (const [name, bytes] of files) {
      manifest.files.push({ path: `${assetBase}/${name}`, bytes: bytes.length,
        sha256: createHash("sha256").update(bytes).digest("hex") });
    }
    retainedBuilds.push(assetBase);
    if (retainedBuilds.length === historyLimit) break;
  }
  if (retainedBuilds.length < historyLimit) {
    assert.notEqual(git(repositoryRoot, ["rev-parse", "--is-shallow-repository"]).trim(), "true",
      "PAGES_SHALLOW_HISTORY: fetch full history before publishing");
  }
  manifest.retainedBuilds = retainedBuilds;
  manifest.files.sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
  await writeFile(path.join(outputRoot, "release-manifest.json"), JSON.stringify(manifest, null, 2) + "\n");
  return verifySite(outputRoot);
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  const output = path.resolve(process.argv[2] ?? "_site");
  const manifest = await buildPages(output, { historyRef: process.argv[3] ?? "HEAD" });
  console.log(`Built and verified ${manifest.assetBase}; retained: ${manifest.retainedBuilds.join(", ")}`);
}
