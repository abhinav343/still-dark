// Build the four sites once and hand each test file its own stable copy.
// node --test runs files in parallel processes and scripts/build.mjs empties dist/ first,
// so a lock folder lets one process build while the others wait. The copy in the system
// temp folder is keyed by a hash of the sources, so it is rebuilt only when they change.
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { cp, mkdir, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";

const run = promisify(execFile);
export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

async function sourceKey() {
  const hash = createHash("sha256").update(ROOT);
  for (const top of ["src", "kit", "scripts/build.mjs", "scripts/headers.mjs", "scripts/preload.mjs", "config", "vendor/agentic-web/skills"]) {
    const full = path.join(ROOT, top);
    const files = (await stat(full)).isFile() ? [full]
      : (await readdir(full, { recursive: true, withFileTypes: true })).filter((e) => e.isFile()).map((e) => path.join(e.parentPath, e.name)).sort();
    for (const file of files) hash.update(file).update(await readFile(file));
  }
  return hash.digest("hex").slice(0, 16);
}

const exists = (file) => stat(file).then(() => true, () => false);

async function withLock(folder, work) {
  const give = Date.now() + 90_000;
  for (;;) {
    try { await mkdir(folder); break; } catch (error) {
      if (error.code !== "EEXIST" && error.code !== "EPERM") throw error;
      const age = await stat(folder).then((s) => Date.now() - s.mtimeMs, () => 0);
      if (age > 120_000) await rm(folder, { recursive: true, force: true }); // left by a killed run
      else if (Date.now() > give) throw new Error(`Another test run holds ${folder}.`);
      else await new Promise((resolve) => setTimeout(resolve, 200));
    }
  }
  try { return await work(); } finally { await rm(folder, { recursive: true, force: true }); }
}

/** Return { local, prod }: folders that each hold the four built sites. */
export async function builtSites() {
  const key = await sourceKey();
  const base = path.join(os.tmpdir(), `still-dark-test-${key}`);
  const out = { local: path.join(base, "local"), prod: path.join(base, "prod") };
  await mkdir(base, { recursive: true });
  await withLock(path.join(os.tmpdir(), "still-dark-test.lock"), async () => {
    if (await exists(path.join(base, "done"))) return;
    // Drop copies of older sources, once no run can still be using them.
    for (const name of await readdir(os.tmpdir())) {
      if (!/^still-dark-test-[0-9a-f]{16}$/.test(name) || name === path.basename(base)) continue;
      const age = await stat(path.join(os.tmpdir(), name)).then((s) => Date.now() - s.mtimeMs, () => 0);
      if (age > 3_600_000) await rm(path.join(os.tmpdir(), name), { recursive: true, force: true });
    }
    // prod first, so dist/ is left as a local build.
    for (const env of ["prod", "local"]) {
      await run(process.execPath, [path.join(ROOT, "scripts/build.mjs"), "--env", env], { cwd: ROOT });
      await rm(out[env], { recursive: true, force: true });
      await cp(path.join(ROOT, "dist"), out[env], { recursive: true });
    }
    await writeFile(path.join(base, "package.json"), '{ "type": "module" }\n');
    await writeFile(path.join(base, "done"), "");
  });
  return out;
}

export const readJson = async (...parts) => JSON.parse(await readFile(path.join(...parts), "utf8"));
