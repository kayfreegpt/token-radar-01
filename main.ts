// Token Radar entrypoint. Node 22, standard library only, no network.
//
// Reads the sealed snapshot, scores every protocol with the cohort-multiple
// model in lib/radar.ts, and writes the whole graded bundle:
//   board.json    the ranked rows
//   data.js       the same rows plus validation, as window.RADAR for the page
//   dashboard/    the static page, copied through untouched
//   screenshots/  the four captured views, copied through untouched
//   dossier.json  what buildDossier writes from dashboard/ and screenshots/
//
// Everything is derived from the snapshot, so two runs write identical bytes.

import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync, copyFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { buildDossier } from "./vendor/makefun-board.ts";
import { buildRadar } from "./lib/radar.ts";

function pickArg(name: string, fallback: string): string {
  const argv = process.argv.slice(2);
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === name && i + 1 < argv.length) return argv[i + 1];
    if (argv[i].startsWith(`${name}=`)) return argv[i].slice(name.length + 1);
  }
  return fallback;
}

function snapshotPath(raw: string): string {
  const target = resolve(raw);
  if (existsSync(target) && statSync(target).isDirectory()) {
    return join(target, "snapshot.json");
  }
  return target;
}

function outputDir(raw: string): string {
  return resolve(raw);
}

/**
 * Refuse to run when the page is not servable: index.html must be there and
 * at least one stylesheet and one script must sit under dashboard/, so the
 * gate's dashboard_files row cannot fail on a missing file.
 */
function ensurePage(dir: string): void {
  const missing: string[] = [];
  if (!existsSync(join(dir, "index.html"))) missing.push("index.html");
  let css = 0;
  let js = 0;
  const walk = (d: string): void => {
    for (const entry of readdirSync(d, { withFileTypes: true })) {
      const full = join(d, entry.name);
      if (entry.isDirectory()) {
        walk(full);
      } else if (entry.name.endsWith(".css")) {
        css++;
      } else if (entry.name.endsWith(".js")) {
        js++;
      }
    }
  };
  if (existsSync(dir)) walk(dir);
  if (css === 0) missing.push("a .css file");
  if (js === 0) missing.push("a .js file");
  if (missing.length > 0) {
    throw new Error(`dashboard/ is incomplete, missing ${missing.join(" and ")}`);
  }
}

function copyTree(from: string, to: string): void {
  mkdirSync(to, { recursive: true });
  for (const entry of readdirSync(from, { withFileTypes: true })) {
    const src = join(from, entry.name);
    const dst = join(to, entry.name);
    if (entry.isDirectory()) {
      copyTree(src, dst);
    } else {
      copyFileSync(src, dst);
    }
  }
}

function main(): void {
  const here = dirname(fileURLToPath(import.meta.url));
  const input = snapshotPath(pickArg("--input", "/input/snapshot.json"));
  const out = outputDir(
    pickArg("--output", process.env.MAKEFUN_OUTPUT_DIR ?? "/output"),
  );
  const dashDir = join(here, "dashboard");
  const shotDir = join(here, "screenshots");
  ensurePage(dashDir);

  const snapshot = JSON.parse(readFileSync(input, "utf8"));
  const result = buildRadar(snapshot);
  const rows = result.rows;
  const watchlistCovered = rows.filter((r) => r.lane === "Watchlist").length;

  mkdirSync(out, { recursive: true });
  writeFileSync(join(out, "board.json"), JSON.stringify({ rows }));
  const pageData = {
    asOf: result.asOf,
    total: rows.length,
    watchlistCovered,
    watchlistTotal: snapshot.watchlist.length,
    priced: result.validation.priced,
    validation: result.validation,
    rows,
  };
  writeFileSync(
    join(out, "data.js"),
    `window.RADAR = ${JSON.stringify(pageData)};\n`,
  );
  copyTree(dashDir, join(out, "dashboard"));
  if (existsSync(shotDir)) copyTree(shotDir, join(out, "screenshots"));
  const dossier = buildDossier(out, { text_max_bytes: 65536 });
  writeFileSync(join(out, "dossier.json"), dossier);

  const lanes = new Map<string, number>();
  for (const r of rows) lanes.set(r.lane, (lanes.get(r.lane) ?? 0) + 1);
  console.log(
    `radar: scored ${rows.length} protocols (${watchlistCovered} watchlist, ` +
      `${lanes.get("Discovery") ?? 0} discovery, ${lanes.get("Recorded token") ?? 0} recorded, ` +
      `${lanes.get("Structural review") ?? 0} structural); ` +
      `audit ${result.validation.audit.toFixed(2)}x vs baseline ${result.validation.auditBaseline.toFixed(2)}x; ` +
      `wrote ${out}`,
  );
}

main();
