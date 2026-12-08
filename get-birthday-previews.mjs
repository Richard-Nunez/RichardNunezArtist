import { readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";

const file = resolve(process.argv[2] || "src/data/site.ts");
const album = "Happy Birthday to Who?!";
const artist = "Mr. Really?!";
const normalize = value => String(value || "").normalize("NFKD").toLowerCase().replace(/[^a-z0-9]/g, "");
const matches = row => normalize(row.artistName) === normalize(artist)
  && normalize(row.collectionName) === normalize(album);
const get = async (endpoint, params) => {
  const url = new URL("https://itunes.apple.com/" + endpoint);
  for (const [key, value] of Object.entries(params)) url.searchParams.set(key, String(value));
  const response = await fetch(url, { signal: AbortSignal.timeout(15000) });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return (await response.json()).results || [];
};

const source = await readFile(file, "utf8");
const block = /export const BIRTHDAY_TRACKS = \[([\s\S]*?)\] as const;/;
const original = source.match(block)?.[0];
if (!original) throw new Error("BIRTHDAY_TRACKS not found. Install the birthday album update first.");
const rows = [...original.matchAll(/\{\s*n:\s*(\d+),\s*title:\s*("(?:\\.|[^"\\])*"),\s*time:\s*"[^"]*",\s*preview:\s*"[^"]*"\s*\}/g)];
if (rows.length !== 21) throw new Error("Expected exactly 21 birthday tracks. No files changed.");
const found = new Map();
let albumUrl = "";
function collect(results) {
  for (const row of results) {
    if (!matches(row)) continue;
    if (row.collectionViewUrl?.startsWith("https://")) albumUrl ||= row.collectionViewUrl;
    if (row.kind !== "song" || !row.previewUrl?.startsWith("https://")) continue;
    const expected = rows.find(r => Number(r[1]) === Number(row.trackNumber)
      && normalize(JSON.parse(r[2])) === normalize(row.trackName));
    if (expected) found.set(Number(expected[1]), row.previewUrl);
  }
}
for (const country of ["US", "GB", "CA", "IN"]) {
  try {
    const result = await get("search", { term: album, entity: "song", country, limit: 200 });
    collect(result);
    const collections = new Set(result.filter(matches).map(r => r.collectionId).filter(Boolean));
    if (!collections.size) {
      const albums = await get("search", { term: artist, entity: "album", country, limit: 200 });
      for (const row of albums.filter(matches)) collections.add(row.collectionId);
    }
    for (const id of collections) {
      collect(await get("lookup", { id, entity: "song", country, limit: 200 }));
    }
  } catch (e) {
    console.warn(country + ": " + e.message);
  }
  console.log(country + ": " + found.size + "/21 matched previews");
  if (found.size === 21) break;
}
for (const row of rows) {
  const n = Number(row[1]);
  console.log(`${n}. ${JSON.parse(row[2])}: ${found.get(n) || "NO PREVIEW FOUND"}`);
}
if (found.size !== 21) {
  console.error("Could not retrieve all 21 previews. site.ts was not edited. Send this output for review.");
  process.exitCode = 1;
} else {
  let updated = original;
  for (const row of rows) {
    updated = updated.replace(row[0], row[0].replace(/preview:\s*"[^"]*"/, "preview: " + JSON.stringify(found.get(Number(row[1])))));
  }
  let final = source.replace(original, updated);
  if (albumUrl && !final.includes(JSON.stringify(albumUrl))) {
    final = final.replace(/(export const BIRTHDAY = \{[\s\S]*?stores: \[)/, "$1\n    { id: \"apple\", label: \"Apple Music\", href: " + JSON.stringify(albumUrl) + " },");
  }
  await writeFile(file, final);
  console.log("Success: all 21 preview URLs saved to " + file);
}
