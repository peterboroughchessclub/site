/**
 * Loads the data of the Django site, from a file that `manage.py dumpdata club` wrote.
 *
 *   node scripts/import-django.ts <file>                       only reads the file and says what is in it
 *   node scripts/import-django.ts <file> --local               loads it into the database on this computer
 *   node scripts/import-django.ts <file> --remote              loads it into the real one
 *
 * If there is data already, `--replace` is needed too. A copy of the database is then saved in `local` first, and all
 * of it is replaced except the accounts. The file has private details in it: keep it out of the repository.
 */
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { parseArgs } from 'node:util';
import { runnerImport } from 'vite';

const project = join(import.meta.dirname, '..');
const { positionals, values: options } = parseArgs({
  allowPositionals: true,
  options: { local: { type: 'boolean' }, remote: { type: 'boolean' }, replace: { type: 'boolean' } },
});
const [path] = positionals;
if (!path || positionals.length > 1) stop('Say which file to import');
if (options.local && options.remote) stop('Say --local or --remote, not both');
const where = options.remote ? '--remote' : '--local';

// The rules are written for the browser and Cloudflare. Vite makes them run here too.
const { module } = await runnerImport<typeof import('./django-export')>(join(import.meta.dirname, 'django-export.ts'), { configFile: false, root: project });
const { tables, problems, remarks } = attempt(() => module.readExport(readText(path)));

console.log('In the file:');
for (const [name, rows] of Object.entries(tables)) console.log(`  ${name.padEnd(17)}${String(rows.length).padStart(6)}`);
for (const remark of remarks) console.log(`  ${remark}`);
if (problems.length) {
  console.error(`\n${String(problems.length)} problems, so nothing can be loaded:`);
  for (const problem of problems.slice(0, 50)) console.error(`  ${problem}`);
  process.exit(1);
}
if (!options.local && !options.remote) {
  console.log('\nEverything in it can be loaded. Nothing was loaded: say --local or --remote for that.');
  process.exit(0);
}

const names = Object.keys(tables);
const before = count();
// Two sets of templates come with an empty database.
const isEmpty = names.every((name) => name.endsWith('Templates') || !before[name]);
if (!isEmpty) {
  if (!options.replace) stop('\nThere is data in that database already. Say --replace to replace all of it with this file.');
  mkdirSync(join(project, 'local'), { recursive: true });
  const copy = join(project, 'local', `before-import-${where.slice(2)}-${new Date().toISOString().replace(/\D/g, '').slice(0, 14)}.sql`);
  wrangler(`d1 export club ${where} --output "${copy}"`);
  writeFileSync(copy, module.restorable(readFileSync(copy, 'utf8')));
  console.log(`\nA copy of what was there is in ${relative(process.cwd(), copy)}`);
}

const folder = mkdtempSync(join(tmpdir(), 'club-'));
try {
  const file = join(folder, 'import.sql');
  writeFileSync(file, module.toSql(tables));
  wrangler(`d1 execute club ${where} --yes --file "${file}"`);
} finally {
  rmSync(folder, { recursive: true });
}

const after = count();
const wrong = names.filter((name) => after[name] !== tables[name]?.length);
if (wrong.length) stop(`\nNot everything arrived. Look at: ${wrong.join(', ')}`);
console.log('\nEverything was loaded, and the numbers of rows agree.');

function readText(from: string): string {
  const bytes = readFileSync(from);
  // `>` in PowerShell writes UTF-16. The decoders also take away the mark at the start.
  return new TextDecoder(bytes[0] === 0xff && bytes[1] === 0xfe ? 'utf-16le' : 'utf-8', { fatal: true }).decode(bytes);
}

function count(): Record<string, number> {
  const sql = `SELECT ${names.map((name) => `(SELECT count(*) FROM ${name}) AS ${name}`).join()}`;
  const [answer] = JSON.parse(wrangler(`d1 execute club ${where} --json --command "${sql}"`)) as { results: Record<string, number>[] }[];
  return answer?.results[0] ?? stop('The database did not answer');
}

function wrangler(command: string): string {
  const { status, stdout, stderr } = spawnSync(`npx --yes wrangler@4 ${command}`, {
    cwd: join(project, 'server'), shell: true, encoding: 'utf8', maxBuffer: 1e9, stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, WRANGLER_SEND_METRICS: 'false', WRANGLER_HIDE_BANNER: 'true' },
  });
  if (status !== 0) stop(`\nThe database did not take it. Nothing changed.\n${stderr || stdout}`);
  return stdout;
}

function attempt<T>(work: () => T): T {
  try {
    return work();
  } catch (error) {
    return stop(error instanceof Error ? error.message : String(error));
  }
}

function stop(message: string): never {
  console.error(message);
  process.exit(1);
}
