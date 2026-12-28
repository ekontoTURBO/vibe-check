// Copies the parts both versions share from the terminal add-on (github.com/ekontoTURBO/vibe-check-next),
// so a step works the same in both. Usage: node scripts/sync-shared.mjs [path to that repo] [--check]
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const isCheck = args.includes('--check');
const from = resolve(args.find((arg) => !arg.startsWith('--')) ?? join(root, '..', 'vibe-check-next'));
const read = (file) => readFileSync(join(from, file), 'utf8').replaceAll('\r\n', '\n');

function before(text, mark) {
	const at = text.indexOf(mark);
	if (at < 0) {
		throw new Error(`"${mark}" was not found: the terminal version changed, so look at this script again.`);
	}
	return text.slice(0, at).trimEnd() + '\n';
}

const NOTE = '// Copied by scripts/sync-shared.mjs. Change it in vibe-check-next, not here.\n';
const local = (text) => NOTE + text.replaceAll("'../types'", "'./types'");
const files = {
	'coach.ts': local(read('ambient/coach.ts')),
	'journey.ts': local(read('ambient/journey.ts')),
	'nudge.ts': local(read('ambient/nudge.ts')),
	'glitch.ts': local(before(read('ambient/glitch.tsx'), 'type Run =').replace("import type { Elements } from 'claude-code'\n\n", '').replace('const PALETTE', 'export const PALETTE')),
	'types.ts': local(before(read('types/index.d.ts'), 'declare module')),
	'SKILL.md': read('skills/next/SKILL.md'),
};

mkdirSync(join(root, 'src', 'shared'), { recursive: true });
let isStale = false;
for (const [name, text] of Object.entries(files)) {
	const path = join(root, 'src', 'shared', name);
	if (!isCheck) {
		writeFileSync(path, text);
	} else if (readFileSync(path, 'utf8') !== text) {
		console.error(`out of date: src/shared/${name}`);
		isStale = true;
	}
}
if (isStale) {
	process.exit(1);
}
console.log(isCheck ? 'shared files are up to date' : `copied ${Object.keys(files).length} files`);
