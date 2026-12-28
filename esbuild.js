const esbuild = require('esbuild');

const production = process.argv.includes('--production');
const watch = process.argv.includes('--watch');
const common = { bundle: true, minify: production, sourcemap: !production, sourcesContent: false, logLevel: 'info', loader: { '.md': 'text' } };

const builds = [
	{ ...common, entryPoints: ['src/extension.ts'], format: 'cjs', platform: 'node', target: 'node20', outfile: 'dist/extension.js', external: ['vscode'] },
	{ ...common, entryPoints: ['src/webview/index.ts'], format: 'iife', platform: 'browser', target: 'es2022', outfile: 'media/panel.js' },
];

async function main() {
	if (!watch) {
		await Promise.all(builds.map((options) => esbuild.build(options)));
		return;
	}
	const contexts = await Promise.all(builds.map((options) => esbuild.context(options)));
	await Promise.all(contexts.map((context) => context.watch()));
}

main().catch(() => process.exit(1));
