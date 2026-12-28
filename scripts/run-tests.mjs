// Bundles src/test/*.test.ts (or the files named on the command line) and runs them in plain Node, without an editor.
import { spawnSync } from 'node:child_process';
import { readdirSync, rmSync } from 'node:fs';
import { basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import esbuild from 'esbuild';

process.chdir(fileURLToPath(new URL('..', import.meta.url)));
const named = process.argv.slice(2);
const entryPoints = named.length ? named : readdirSync('src/test').filter((file) => file.endsWith('.test.ts')).map((file) => `src/test/${file}`);
rmSync('out-unit', { recursive: true, force: true });
await esbuild.build({ entryPoints, outdir: 'out-unit', bundle: true, platform: 'node', format: 'esm', target: 'node22', sourcemap: 'inline', loader: { '.md': 'text' }, outExtension: { '.js': '.mjs' }, logLevel: 'warning' });
const files = entryPoints.map((file) => `out-unit/${basename(file, '.ts')}.mjs`);
process.exit(spawnSync(process.execPath, ['--test', ...files], { stdio: 'inherit' }).status ?? 1);
