// Loads the bundled data files. Works in a page, in the hidden bridge frame and in Node.

const cache = new Map();

async function read(name) {
  const url = new URL(`../data/${name}`, import.meta.url);
  if (url.protocol === "file:") {
    const { readFile } = await import("node:fs/promises");
    return JSON.parse(await readFile(url, "utf8"));
  }
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Could not load data/${name} (${response.status}).`);
  return response.json();
}

/** Read one data file, once. A failed read is tried again on the next call. */
export function loadData(name) {
  if (!cache.has(name)) {
    const loading = read(name);
    loading.catch(() => cache.delete(name));
    cache.set(name, loading);
  }
  return cache.get(name);
}

export const loadPlanets = async () => (await loadData("planets.json")).planets;

/** The directory of partner domes. The build writes it, so the source tree has none. */
export async function loadPartners() {
  try {
    return await loadData("partners.json");
  } catch (error) {
    if (error.code === "ENOENT") return [];
    throw error;
  }
}
