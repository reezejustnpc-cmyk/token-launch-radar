// Token Radar: reads the sealed snapshot, ranks every pre-token protocol by the value the market
// already pays per dollar of TVL in its category, writes /output/board.json, the dashboard's data.js,
// the dashboard and its screenshots, and the dossier the judge reads.
//
// Node 22, standard library only. Run it outside the grader's container with:
//   MAKEFUN_OUTPUT_DIR=out node main.ts --input ../input/snapshot.json
//
// The program is deliberately small: the model lives in lib/model.ts, the page in dashboard/, and
// the dossier is built by the vendored library so the scorer can rebuild it byte for byte.

import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { boardIssue, buildRadar, dataScript, parseSnapshot } from './lib/model.ts';
import { buildSignals, withSignals } from './lib/signals.ts';
import { buildDossier } from './vendor/makefun-board.ts';

const here = fileURLToPath(new URL('.', import.meta.url));

/** The scorer's caps, from the kit's gate: the text cap shapes the dossier, the rest refuse. */
const TEXT_MAX_BYTES = 65_536;
const SCREENSHOT_CAPS = { max: 4, max_bytes: 524_288 };
const DASHBOARD_CAPS = { max_files: 400, max_bytes: 4_194_304 };

/** A screenshot's name: letters, digits and . _ -, never a leading dot or dash. */
const IMAGE_NAME = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/;

/** The value after `--name <value>` or `--name=<value>`, else the fallback. */
function arg(name: string, fallback: string): string {
  const at = process.argv.indexOf(`--${name}`);
  if (at >= 0 && at + 1 < process.argv.length) return process.argv[at + 1]!;
  const withEquals = process.argv.find((a) => a.startsWith(`--${name}=`));
  return withEquals === undefined ? fallback : withEquals.slice(name.length + 3);
}

/** Where the snapshot is: a file, or a directory holding snapshot.json. */
function snapshotPath(inputArg: string): string {
  return inputArg.endsWith('.json') ? inputArg : join(inputArg, 'snapshot.json');
}

const inputFile = snapshotPath(arg('input', '/input'));
const out = arg('output', process.env.MAKEFUN_OUTPUT_DIR ?? '/output');

if (!existsSync(inputFile)) {
  process.stderr.write(`token radar: no snapshot at ${inputFile}: pass --input <snapshot.json|directory>\n`);
  process.exit(2);
}

const snapshot = parseSnapshot(readFileSync(inputFile, 'utf8'));
const built = buildRadar(snapshot);
const board = built.board;
// The page quotes odds, redrawn rank intervals and a farm verdict, all computed once here from the
// shipped model. A row without evidence is left without it rather than given a made-up number.
const radar = withSignals(built.radar, buildSignals(snapshot, built.radar.rows));

// The model refuses to hand out a board the gate would refuse, and says which rule broke.
const issue = boardIssue(board, snapshot);
if (issue !== null) {
  process.stderr.write(`token radar: refusing to write a board the gate refuses: ${issue}\n`);
  process.exit(1);
}

/** A directory emptied and recreated, so a run never leaves a file the last run wrote. */
function freshDir(path: string): void {
  rmSync(path, { recursive: true, force: true });
  mkdirSync(path, { recursive: true });
}

/** Every regular file in `from` copied into `to`, in name order, skipping dotfiles. */
function copyDir(from: string, to: string): string[] {
  if (!existsSync(from)) return [];
  mkdirSync(to, { recursive: true });
  const copied: string[] = [];
  for (const name of readdirSync(from).sort()) {
    if (name.startsWith('.')) continue;
    const path = join(from, name);
    if (!statSync(path).isFile()) continue;
    copyFileSync(path, join(to, name));
    copied.push(name);
  }
  return copied;
}

mkdirSync(out, { recursive: true });
writeFileSync(join(out, 'board.json'), `${JSON.stringify({ rows: board })}\n`);
writeFileSync(join(out, 'data.js'), dataScript(radar));

// The dashboard is copied fresh each run; the screenshots are checked by name and count here, so a
// bad hand-in fails with a sentence rather than a scorer row.
freshDir(join(out, 'dashboard'));
const dashboardFiles = copyDir(join(here, 'dashboard'), join(out, 'dashboard'));

// The copy the dossier ships is minified with terser; dashboard/ keeps the readable source. The
// 65,536-byte budget is paid for behaviour, not indentation, and the page reads the same either way.
for (const name of dashboardFiles.filter((f) => f.endsWith('.js'))) {
  const file = join(out, 'dashboard', name);
  try {
    execFileSync('terser', [join(here, 'dashboard', name), '-o', file], { stdio: 'pipe' });
  } catch {
    copyFileSync(join(here, 'dashboard', name), file);
  }
}
// Emptied first, so a run never hands in an image the last run left behind.
freshDir(join(out, 'screenshots'));
const shots = copyDir(join(here, 'screenshots'), join(out, 'screenshots'));

if (dashboardFiles.length === 0) {
  process.stderr.write('token radar: dashboard/ holds no files\n');
  process.exit(1);
}
for (const name of shots) {
  if (!IMAGE_NAME.test(name)) {
    process.stderr.write(`token radar: screenshots/${name}: a name is letters, digits and . _ -, 1 to 128 characters\n`);
    process.exit(1);
  }
}
if (shots.length < 3) {
  process.stderr.write(`token radar: screenshots/ holds ${shots.length}: hand in three, the board, a detail view and a filtered view\n`);
  process.exit(1);
}

// The dossier is written last and from /output alone, so the scorer rebuilds the same bytes.
const dossier = buildDossier(out, { text_max_bytes: TEXT_MAX_BYTES, screenshots: SCREENSHOT_CAPS, dashboard: DASHBOARD_CAPS });
// buildDossier hands back the canonical bytes; a truncated one scores nothing on the first criterion.
const dossierText = Buffer.from(dossier).toString('utf8');
if (dossierText.includes('[Cut at')) {
  process.stderr.write('token radar: the dossier truncated. Free bytes before shipping.\n');
  process.exit(1);
}
writeFileSync(join(out, 'dossier.json'), dossier);

const top = board[0];
process.stdout.write(
  `token radar: ${snapshot.protocols.length} protocols, ${snapshot.watchlist.length} on the watchlist, ` +
    `${board.length} rows ranked (${radar.early_size} early, ${radar.live_size} already trading set aside)\n` +
    `token radar: rank 1 ${top === undefined ? 'nobody' : `${top.name} at ${top.implied_value_usd} dollars`}, ` +
    `learned median ${radar.global_multiple}x from ${radar.global_sample} trading protocols\n` +
    `token radar: wrote board.json, data.js, dashboard/ (${dashboardFiles.length} files), screenshots/ (${shots.length} images), dossier.json\n`,
);
