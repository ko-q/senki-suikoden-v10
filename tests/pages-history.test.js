import test from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { cp, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { buildPages } from "../scripts/build-pages.mjs";
import { GAME_VERSION } from "../src/config/version.js";

const run = promisify(execFile);

test("Pages serves the original resources of two cached entries alongside the current release", async (t) => {
  const temporary = await mkdtemp(path.join(tmpdir(), "senki-pages-history-"));
  t.after(() => rm(temporary, { recursive: true, force: true }));
  const repo = path.join(temporary, "repo");
  for (const dir of ["src/app", "src/config", "src/definitions", "assets", "styles", "scripts", "docs"]) {
    await mkdir(path.join(repo, dir), { recursive: true });
  }
  const git = (...args) => run("git", args, { cwd: repo });
  const put = (file, content) => writeFile(path.join(repo, file), content);
  const commit = async (message) => {
    await git("add", ".");
    await git("commit", "-qm", message);
  };
  await git("init", "-q");
  await git("config", "user.name", "Pages Test");
  await git("config", "user.email", "test@example.invalid");
  await git("config", "core.autocrlf", "false");
  await git("config", "commit.gpgSign", "false");
  await git("config", "core.hooksPath", "no-test-hooks");

  await put("package.json", '{"type":"module"}\n');
  await put("index.html", '<link href="./styles/main.css"><link href="./styles/player-interface.css">\n' +
    '<section id="stageSelectOverlay"></section><script type="module" src="./src/app/bootstrap.js"></script>\n');
  await put("src/definitions/v9-characters.js", "export const characters = [];\n");
  const chapters = Array.from({ length: 9 }, (_, index) => ({ id: `chapter_${index + 1}`, title: `Chapter ${index + 1}` }));
  await put("src/definitions/v9-opening-stage-source.js", `export const V9_OPENING_STAGE_SOURCE = ${JSON.stringify(chapters)};\n`);
  await put("styles/main.css", "body { margin: 0; }\n");
  await put("docs/private-plan.txt", "never ship this file");
  await put("scripts/private-tool.js", "throw new Error('not part of the game');\n");
  for (const name of ["build-site.mjs", "site-package.mjs"]) {
    await cp(new URL(`../scripts/${name}`, import.meta.url), path.join(repo, "scripts", name));
  }
  const portraits = {
    expired: "lu_zhishen", first: "dong_chao", second: "lin_chong", current: "song_jiang"
  };
  const portraitSource = label => new URL(`../assets/portraits/${portraits[label]}.jpg`, import.meta.url);

  async function release(label, version) {
    await put("src/config/version.js", `export const GAME_VERSION = "${version}";\nexport const CONTENT_REVISION = "v10-v9-chapter-catalog-9";\n`);
    await put("src/app/bootstrap.js", `import { chapter } from "./stage.js";\nconsole.log("${label}", chapter);\n`);
    await put("src/app/stage.js", `export const chapter = "${label}";\n`);
    await put("styles/player-interface.css", `/* ${label} */ .chapter { background-image: url("../assets/portrait.jpg"); }\n`);
    await cp(portraitSource(label), path.join(repo, "assets/portrait.jpg"));
    await commit(`release ${label}`);
  }

  // Capture what a browser actually received on each ordinary single-release build.
  async function published(label) {
    const dir = path.join(temporary, label);
    await run(process.execPath, ["scripts/build-site.mjs", dir], { cwd: repo });
    return {
      dir,
      html: await readFile(path.join(dir, "index.html"), "utf8"),
      manifest: JSON.parse(await readFile(path.join(dir, "release-manifest.json"), "utf8"))
    };
  }
  const previousVersion = "10.0.0-dev.42";
  await release("expired", previousVersion);
  await release("first", previousVersion);
  const first = await published("first");
  await release("second", previousVersion);
  const second = await published("second");
  await release("current", GAME_VERSION);
  await release("second", previousVersion);
  await release("current", GAME_VERSION);
  await put("docs/private-plan.txt", "deployment notes only");
  await commit("documentation");
  await put("assets/portrait.jpg", "uncommitted working copy");

  const site = path.join(temporary, "pages");
  const result = await buildPages(site, { repositoryRoot: repo });
  const manifest = JSON.parse(await readFile(path.join(site, "release-manifest.json"), "utf8"));
  assert.equal(manifest.assetBase, result.assetBase);
  assert.deepEqual(manifest.retainedBuilds, [second.manifest.assetBase, first.manifest.assetBase]);
  assert.deepEqual((await readdir(path.join(site, "builds"))).sort(),
    [manifest.assetBase, ...manifest.retainedBuilds].map(base => path.basename(base)).sort());
  assert.ok((await readFile(path.join(site, "index.html"), "utf8")).includes(`./${manifest.assetBase}/src/app/bootstrap.js`));
  assert.deepEqual(await readFile(path.join(site, manifest.assetBase, "assets/portrait.jpg")),
    await readFile(portraitSource("current")));
  assert.ok(manifest.files.every(file => ["index.html", ".nojekyll"].includes(file.path)
    || [manifest.assetBase, ...manifest.retainedBuilds].some(base =>
      ["src", "styles", "assets"].some(folder => file.path.startsWith(`${base}/${folder}/`)))));

  for (const old of [first, second]) {
    const entries = [...old.html.matchAll(/(?:href|src)="\.\/([^"]+)"/g)].map(match => match[1]);
    assert.equal(entries.length, 3);
    const base = old.manifest.assetBase;
    assert.deepEqual(manifest.files.filter(file => file.path.startsWith(base + "/")),
      old.manifest.files.filter(file => file.path.startsWith(base + "/")));
    for (const file of [...entries, base + "/src/app/stage.js", base + "/assets/portrait.jpg"]) {
      assert.deepEqual(await readFile(path.join(site, file)), await readFile(path.join(old.dir, file)), file);
    }
  }

  // The fixture's history is independent of the CI checkout. A truly shallow
  // deployment with unavailable parents must not silently discard support.
  const shallow = path.join(temporary, "shallow");
  await git("clone", "--quiet", "--depth", "1", pathToFileURL(repo).href, shallow);
  await assert.rejects(buildPages(path.join(temporary, "incomplete"), { repositoryRoot: shallow }), /shallow|depth|history/i);
});
