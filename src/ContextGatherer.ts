import * as vscode from 'vscode';
import * as path from 'path';
import { Capabilities, LineRange, Topic } from './types';

const MAX_FILE_BYTES = 5000;
const MAX_TOTAL_BYTES = 16000;
/** Most files a single "tour" module spans — one lesson per file, capped to the max lesson count. */
const MAX_TOUR_SEGMENTS = 5;

/** Files we look for when generating Infrastructure / Security modules. Order matters — earlier wins on tie. */
const INFRASTRUCTURE_CANDIDATES: string[] = [
	// JavaScript / TypeScript
	'package.json',
	'tsconfig.json',
	'jsconfig.json',
	'eslint.config.mjs',
	'eslint.config.js',
	'.eslintrc.json',
	'biome.json',
	'.prettierrc',
	'.prettierrc.json',
	'esbuild.js',
	'vite.config.ts',
	'vite.config.js',
	'webpack.config.js',
	'rollup.config.js',
	'next.config.js',
	'next.config.ts',
	'turbo.json',
	'nx.json',
	'jest.config.ts',
	'jest.config.js',
	'vitest.config.ts',
	'vitest.config.js',
	'tailwind.config.js',
	'tailwind.config.ts',
	'postcss.config.js',
	'babel.config.js',
	'.swcrc',
	// Bun / Deno
	'bunfig.toml',
	'deno.json',
	'deno.jsonc',
	// Python
	'pyproject.toml',
	'requirements.txt',
	'setup.py',
	'setup.cfg',
	'Pipfile',
	'poetry.lock',
	// Rust
	'Cargo.toml',
	// Go
	'go.mod',
	// Java / Kotlin / JVM
	'pom.xml',
	'build.gradle',
	'build.gradle.kts',
	'settings.gradle',
	'settings.gradle.kts',
	// .NET
	'global.json',
	'Directory.Build.props',
	// Ruby
	'Gemfile',
	'Rakefile',
	// PHP
	'composer.json',
	// C / C++
	'CMakeLists.txt',
	'Makefile',
	'conanfile.txt',
	'vcpkg.json',
	// Swift / iOS / macOS
	'Package.swift',
	'Podfile',
	// Elixir / Erlang
	'mix.exs',
	'rebar.config',
	// Haskell
	'package.yaml',
	'stack.yaml',
	// Dart / Flutter
	'pubspec.yaml',
	// Containers
	'Dockerfile',
	'docker-compose.yml',
	'docker-compose.yaml',
	'.dockerignore',
	// CI
	'.github/workflows/ci.yml',
	'.gitlab-ci.yml',
	'.circleci/config.yml',
	'azure-pipelines.yml',
	'Jenkinsfile',
	'.drone.yml',
	'.travis.yml',
	// Editor / repo standards
	'.editorconfig',
	'.gitattributes',
];

/** Regex used by the last-chance scan for any config-shaped file at workspace root. */
const CONFIG_FILE_PATTERN =
	/^(\.[^/]+|.+\.(json|jsonc|yaml|yml|toml|ini|conf))$|^Makefile$|^Dockerfile.*|^[A-Z][a-zA-Z]+file$|.+\.(gradle|gradle\.kts|gemspec|cabal)$/;

/** Source-code file extensions the Security topic scans for when no editor is active. */
const SOURCE_FILE_PATTERN =
	/\.(ts|tsx|js|jsx|mjs|cjs|py|rs|go|java|kt|kts|cs|cpp|cc|cxx|c|h|hpp|rb|php|swift|dart|ex|exs|hs|scala|clj|lua|sh|bash|zsh)$/i;

/** One code chunk a module quizzes on. Mirrors {@link import('./types').ModuleSegment}. */
export interface GatheredSegment {
	label: string;
	content: string;
	sourceFile?: string;
	baseLine: number;
	focusRange?: LineRange;
}

export interface GatheredContext {
	/** Module-level label (e.g. file name, "Project architecture", "Codebase tour: 4 files"). */
	label: string;
	segments: GatheredSegment[];
}

/** What the caller can ask gather() to do. */
export interface GatherOptions {
	/** Pre-supplied code (selection / AI insertion). Skips file discovery. */
	explicitCode?: string;
	explicitFile?: string;
	/** Editor line range of explicitCode (its first line = baseLine). */
	explicitRange?: { start: number; end: number };
	/** File-relative lines the questions should center on (e.g. the AI's inserted block). */
	focusRange?: { start: number; end: number };
	/** 'auto' (default) tours when there's no clear single subject; 'tour' forces a multi-file tour; 'file' forces the active file only. */
	scope?: 'auto' | 'tour' | 'file';
	/** Source files to deprioritize when picking representative files — defeats "same file every time". */
	avoidFiles?: string[];
}

export async function detectCapabilities(): Promise<Capabilities> {
	const hasActiveEditor = !!vscode.window.activeTextEditor;
	const hasWorkspaceFolder =
		!!vscode.workspace.workspaceFolders && vscode.workspace.workspaceFolders.length > 0;

	let hasPackageJson = false;
	if (hasWorkspaceFolder && vscode.workspace.workspaceFolders) {
		const root = vscode.workspace.workspaceFolders[0].uri;
		try {
			await vscode.workspace.fs.stat(vscode.Uri.joinPath(root, 'package.json'));
			hasPackageJson = true;
		} catch {
			hasPackageJson = false;
		}
	}

	return { hasActiveEditor, hasWorkspaceFolder, hasPackageJson };
}

export function isTopicAvailable(topic: Topic, caps: Capabilities): boolean {
	switch (topic) {
		case 'code':
			return caps.hasActiveEditor || caps.hasWorkspaceFolder;
		case 'infrastructure':
		case 'architecture':
		case 'tools':
			return caps.hasWorkspaceFolder;
		case 'security':
			return caps.hasActiveEditor || caps.hasWorkspaceFolder;
	}
}

export class ContextGatherer {
	async gather(topic: Topic, opts?: GatherOptions): Promise<GatheredContext> {
		if (opts?.explicitCode) {
			const baseLine = opts.explicitRange?.start ?? 0;
			const seg = this.makeSegment(
				`Code from ${opts.explicitFile ? path.basename(opts.explicitFile) : 'selection'}`,
				opts.explicitCode,
				opts.explicitFile,
				baseLine,
				opts.focusRange
			);
			// "Pick a file" sends a whole file with no focus → split into parts so its
			// lessons span the file. A deliberate selection (quizSelection, no scope)
			// or a focused AI insertion stays as one segment.
			if (!seg.focusRange && opts.scope === 'file') {
				return regionContext(seg);
			}
			return { label: seg.label, segments: [seg] };
		}

		switch (topic) {
			case 'code':
				return this.gatherCode(opts);
			case 'infrastructure':
				return this.gatherInfrastructure();
			case 'tools':
				return this.gatherTools();
			case 'architecture':
				return this.gatherArchitecture();
			case 'security':
				return this.gatherSecurity();
		}
	}

	private async gatherCode(opts?: GatherOptions): Promise<GatheredContext> {
		const editor = vscode.window.activeTextEditor;
		const scope = opts?.scope ?? 'auto';

		// An explicit selection in the active editor is always a single-segment subject.
		if (editor && editor.document.uri.scheme === 'file' && !editor.selection.isEmpty) {
			const text = editor.document.getText(editor.selection);
			if (text.trim().length >= 40) {
				const seg = this.makeSegment(
					path.basename(editor.document.fileName),
					text,
					editor.document.fileName,
					editor.selection.start.line
				);
				return { label: seg.label, segments: [seg] };
			}
		}

		const activeSeg = this.activeFileSegment(editor);

		// 'file' scope → just this file, split into parts so its lessons cover
		// different regions instead of re-quizzing one spot.
		if (scope === 'file' && activeSeg) {
			return regionContext(activeSeg);
		}

		// Build a tour across the project so successive modules cover different
		// code instead of re-quizzing one chunk. Anchor on the active file (most
		// relevant to what the learner is doing), then add other representative
		// files, deprioritizing recently-quizzed ones.
		const folders = vscode.workspace.workspaceFolders;
		if (!folders || folders.length === 0) {
			if (activeSeg) {
				return regionContext(activeSeg);
			}
			throw new Error('Open a source file or workspace folder to generate a code lesson.');
		}

		const avoid = new Set((opts?.avoidFiles ?? []).map(normalizePath));
		const segments: GatheredSegment[] = [];
		const used = new Set<string>();
		if (activeSeg && scope !== 'tour') {
			segments.push(activeSeg);
			if (activeSeg.sourceFile) {
				used.add(normalizePath(activeSeg.sourceFile));
			}
		}

		const files = await this.findRepresentativeSourceFiles(folders[0].uri, MAX_TOUR_SEGMENTS);
		// Files we haven't used and aren't asked to avoid come first; avoided ones
		// are kept as a fallback so we never come back empty.
		const fresh = files.filter((f) => !used.has(normalizePath(f.path)) && !avoid.has(normalizePath(f.path)));
		const stale = files.filter((f) => !used.has(normalizePath(f.path)) && avoid.has(normalizePath(f.path)));
		for (const f of [...fresh, ...stale]) {
			if (segments.length >= MAX_TOUR_SEGMENTS) {
				break;
			}
			if (used.has(normalizePath(f.path))) {
				continue;
			}
			used.add(normalizePath(f.path));
			segments.push(this.makeSegment(path.basename(f.path), f.content, f.path, 0));
		}

		if (segments.length === 0) {
			throw new Error(
				"Couldn't find a source file in this workspace to quiz on. " +
					'Vibe Check looks for `.ts/.js/.py/.go/.rs/.java/...` files (skipping `node_modules`, `dist`, etc). ' +
					'Try opening a code file in the editor — Vibe Check will use whatever you have open. ' +
					"Or right-click selected code and choose 'Vibe Check: Quiz Me On Selection'."
			);
		}

		// If the tour collapsed to a single file (small project, or only the active
		// file qualified), split that file into regions so the module still covers
		// multiple PARTS of it rather than re-quizzing one spot across every lesson.
		if (segments.length === 1) {
			return regionContext(segments[0]);
		}

		return { label: `Codebase tour · ${segments.length} files`, segments };
	}

	/** The active editor's whole file as a segment, or null if there's no useful editor. */
	private activeFileSegment(editor: vscode.TextEditor | undefined): GatheredSegment | null {
		if (!editor || editor.document.uri.scheme !== 'file') {
			return null;
		}
		const text = editor.document.getText();
		if (text.trim().length < 40) {
			return null;
		}
		return this.makeSegment(
			path.basename(editor.document.fileName),
			text,
			editor.document.fileName,
			0
		);
	}

	private async gatherInfrastructure(): Promise<GatheredContext> {
		return this.collectFiles(INFRASTRUCTURE_CANDIDATES, 'Infrastructure & build configuration');
	}

	private async gatherTools(): Promise<GatheredContext> {
		// Try language-specific deps files in priority order.
		const candidates: Array<{ name: string; label: string }> = [
			{ name: 'package.json', label: 'package.json (deps + scripts)' },
			{ name: 'Cargo.toml', label: 'Cargo.toml (Rust deps)' },
			{ name: 'pyproject.toml', label: 'pyproject.toml (Python deps)' },
			{ name: 'requirements.txt', label: 'requirements.txt (Python deps)' },
			{ name: 'Pipfile', label: 'Pipfile (Python deps)' },
			{ name: 'go.mod', label: 'go.mod (Go deps)' },
			{ name: 'Gemfile', label: 'Gemfile (Ruby deps)' },
			{ name: 'composer.json', label: 'composer.json (PHP deps)' },
			{ name: 'pom.xml', label: 'pom.xml (Maven deps)' },
			{ name: 'build.gradle', label: 'build.gradle (Gradle deps)' },
			{ name: 'build.gradle.kts', label: 'build.gradle.kts (Gradle deps)' },
			{ name: 'pubspec.yaml', label: 'pubspec.yaml (Dart/Flutter deps)' },
			{ name: 'Package.swift', label: 'Package.swift (Swift deps)' },
			{ name: 'mix.exs', label: 'mix.exs (Elixir deps)' },
			{ name: 'deno.json', label: 'deno.json (Deno deps)' },
			{ name: 'bunfig.toml', label: 'bunfig.toml (Bun deps)' },
		];

		for (const { name, label } of candidates) {
			const found = await this.readWorkspaceFile(name);
			if (!found) {
				continue;
			}

			// Special-case package.json: trim to the relevant fields only.
			if (name === 'package.json') {
				let parsed: Record<string, unknown> = {};
				try {
					parsed = JSON.parse(found.content);
				} catch {
					parsed = {};
				}
				const trimmed = {
					name: parsed.name,
					scripts: parsed.scripts,
					dependencies: parsed.dependencies,
					devDependencies: parsed.devDependencies,
					engines: parsed.engines,
				};
				return this.singleSegmentContext(label, JSON.stringify(trimmed, null, 2), found.path);
			}

			return this.singleSegmentContext(label, this.truncate(found.content, MAX_FILE_BYTES), found.path);
		}

		throw new Error(
			'No dependency manifest found at workspace root. Looked for: package.json, Cargo.toml, pyproject.toml, requirements.txt, go.mod, Gemfile, composer.json, pom.xml, build.gradle, pubspec.yaml, Package.swift, mix.exs, deno.json. Open a project that has one.'
		);
	}

	private async gatherArchitecture(): Promise<GatheredContext> {
		const folders = vscode.workspace.workspaceFolders;
		if (!folders || folders.length === 0) {
			throw new Error('Open a workspace to generate an architecture lesson.');
		}
		const root = folders[0].uri;
		const tree = await this.buildTree(root, 0, 3);
		const parts: string[] = [`=== Project tree (3 levels) ===\n${tree}`];
		let total = tree.length;

		// Add key entry-point files so the model has actual substance to quiz on,
		// not just folder names. Tree alone is too thin and triggers refusals.
		const entryPoints = [
			'package.json',
			'tsconfig.json',
			'pyproject.toml',
			'Cargo.toml',
			'go.mod',
			'README.md',
			'src/index.ts',
			'src/main.ts',
			'src/extension.ts',
			'src/app.ts',
			'src/index.js',
			'src/main.js',
			'src/main.py',
			'src/lib.rs',
			'main.go',
		];
		for (const rel of entryPoints) {
			if (total >= MAX_TOTAL_BYTES) {
				break;
			}
			const file = await this.readFile(vscode.Uri.joinPath(root, rel));
			if (!file) {
				continue;
			}
			// For package.json, trim to just the architecture-relevant fields.
			let content = file;
			if (rel === 'package.json') {
				try {
					const parsed = JSON.parse(file);
					content = JSON.stringify(
						{
							name: parsed.name,
							main: parsed.main,
							module: parsed.module,
							exports: parsed.exports,
							workspaces: parsed.workspaces,
							scripts: parsed.scripts,
							dependencies: parsed.dependencies,
						},
						null,
						2
					);
				} catch {
					content = file;
				}
			}
			const trimmed = this.truncate(content, MAX_FILE_BYTES);
			parts.push(`=== ${rel} ===\n${trimmed}`);
			total += trimmed.length;
		}

		return this.singleSegmentContext('Project architecture', parts.join('\n\n'));
	}

	private async gatherSecurity(): Promise<GatheredContext> {
		const editor = vscode.window.activeTextEditor;
		if (editor && editor.document.uri.scheme === 'file') {
			const text = editor.document.getText();
			if (text.trim().length > 40) {
				const label = `Security review of ${path.basename(editor.document.fileName)}`;
				const seg = this.makeSegment(label, text, editor.document.fileName, 0);
				return { label, segments: [seg] };
			}
		}

		// No useful editor content — find a representative source file from the workspace.
		const folders = vscode.workspace.workspaceFolders;
		if (!folders || folders.length === 0) {
			throw new Error('Open a file or workspace folder to generate a security review.');
		}
		const sourceFile = await this.findRepresentativeSourceFile(folders[0].uri);
		if (sourceFile) {
			const label = `Security review of ${path.basename(sourceFile.path)}`;
			const seg = this.makeSegment(label, sourceFile.content, sourceFile.path, 0);
			return { label, segments: [seg] };
		}

		// Last resort — review whatever config files we can find.
		return this.collectFiles(INFRASTRUCTURE_CANDIDATES, 'Security review of project config');
	}

	private async findRepresentativeSourceFile(
		root: vscode.Uri
	): Promise<{ path: string; content: string } | null> {
		const all = await this.findRepresentativeSourceFiles(root, 1);
		return all[0] ?? null;
	}

	/**
	 * Returns up to `limit` representative source files, shallowest-first (top-level
	 * files are more representative than deeply-nested utilities). Used both for a
	 * single pick and to build a multi-file codebase tour.
	 */
	private async findRepresentativeSourceFiles(
		root: vscode.Uri,
		limit: number
	): Promise<Array<{ path: string; content: string }>> {
		const out: Array<{ path: string; content: string }> = [];
		const seen = new Set<string>();
		const push = (f: { path: string; content: string }) => {
			const key = normalizePath(f.path);
			if (seen.has(key)) {
				return;
			}
			seen.add(key);
			out.push(f);
		};

		// Fast path: well-known top-level directories. Instant for conventional
		// layouts (src/, lib/, app/, source/, root) — avoids the recursive glob.
		const fastDirs = [
			vscode.Uri.joinPath(root, 'src'),
			vscode.Uri.joinPath(root, 'lib'),
			vscode.Uri.joinPath(root, 'app'),
			vscode.Uri.joinPath(root, 'source'),
			root,
		];
		for (const dir of fastDirs) {
			if (out.length >= limit) {
				return out;
			}
			const files = await this.sourceFilesIn(dir, limit - out.length);
			for (const f of files) {
				push(f);
			}
		}
		if (out.length >= limit) {
			return out.slice(0, limit);
		}

		// Slow path: recursive workspace glob. Catches monorepos, Next.js
		// (`pages/`, `components/`, `app/api/`), Django (`apps/myapp/`),
		// Rust workspaces (`crates/foo/src/`), Java (`src/main/java/...`),
		// Go (`cmd/foo/`, `internal/...`), and anything nested deeper than the
		// fast path checks. Respects `files.exclude` and ignores obvious junk.
		try {
			const include = new vscode.RelativePattern(
				root,
				'**/*.{ts,tsx,js,jsx,mjs,cjs,py,rs,go,java,kt,kts,cs,cpp,cc,cxx,c,h,hpp,rb,php,swift,dart,ex,exs,hs,scala,clj,lua,sh,bash,zsh}'
			);
			const exclude =
				'**/{node_modules,dist,out,build,.next,.nuxt,.svelte-kit,.turbo,.cache,vendor,target,coverage,__pycache__,.venv,venv,env,bin,obj,.gradle,Pods,DerivedData}/**';
			const candidates = await vscode.workspace.findFiles(include, exclude, 50);
			// Sort by depth (shallow first) — top-level files are usually more
			// representative of the project than deeply-nested utilities.
			const ranked = candidates
				.map((uri) => ({ uri, depth: uri.path.split('/').length }))
				.sort((a, b) => a.depth - b.depth);
			for (const { uri } of ranked) {
				if (out.length >= limit) {
					break;
				}
				if (seen.has(normalizePath(uri.fsPath))) {
					continue;
				}
				const content = await this.readFile(uri);
				if (content && content.trim().length >= 100) {
					push({ path: uri.fsPath, content });
				}
			}
		} catch (err) {
			console.warn('[VibeCheck] findFiles fallback failed:', err);
		}

		return out.slice(0, limit);
	}

	private async sourceFilesIn(
		dir: vscode.Uri,
		limit: number
	): Promise<Array<{ path: string; content: string }>> {
		const out: Array<{ path: string; content: string }> = [];
		try {
			const entries = await vscode.workspace.fs.readDirectory(dir);
			const files = entries
				.filter(
					([name, type]) => type === vscode.FileType.File && SOURCE_FILE_PATTERN.test(name)
				)
				.map(([name]) => name);
			for (const name of files) {
				if (out.length >= limit) {
					break;
				}
				const fileUri = vscode.Uri.joinPath(dir, name);
				const content = await this.readFile(fileUri);
				if (content && content.trim().length >= 100) {
					out.push({ path: fileUri.fsPath, content });
				}
			}
		} catch {
			// directory doesn't exist or unreadable
		}
		return out;
	}

	private async collectFiles(paths: string[], label: string): Promise<GatheredContext> {
		const folders = vscode.workspace.workspaceFolders;
		if (!folders || folders.length === 0) {
			throw new Error('Open a workspace folder first.');
		}
		const root = folders[0].uri;
		const parts: string[] = [];
		let total = 0;
		for (const rel of paths) {
			if (total >= MAX_TOTAL_BYTES) {
				break;
			}
			const file = await this.readFile(vscode.Uri.joinPath(root, rel));
			if (!file) {
				continue;
			}
			const trimmed = this.truncate(file, MAX_FILE_BYTES);
			parts.push(`=== ${rel} ===\n${trimmed}`);
			total += trimmed.length;
		}
		if (parts.length === 0) {
			// Last-chance scan: glob for any small config-shaped file at workspace root.
			const fallback = await this.scanWorkspaceForConfigs(root);
			if (fallback.length === 0) {
				throw new Error(
					`No config files found at workspace root. Vibe Check looked for: ${paths.slice(0, 8).join(', ')} and ${paths.length - 8} more. ` +
						'Try the Code or Architecture topic instead, or open a project that has a build/config file.'
				);
			}
			return this.singleSegmentContext(label, fallback.join('\n\n'));
		}
		return this.singleSegmentContext(label, parts.join('\n\n'));
	}

	private async scanWorkspaceForConfigs(root: vscode.Uri): Promise<string[]> {
		try {
			const entries = await vscode.workspace.fs.readDirectory(root);
			const candidates = entries
				.filter(([name, type]) => type === vscode.FileType.File && CONFIG_FILE_PATTERN.test(name))
				.map(([name]) => name)
				.slice(0, 6);
			const parts: string[] = [];
			let total = 0;
			for (const name of candidates) {
				if (total >= MAX_TOTAL_BYTES) {
					break;
				}
				const file = await this.readFile(vscode.Uri.joinPath(root, name));
				if (!file) {
					continue;
				}
				const trimmed = this.truncate(file, MAX_FILE_BYTES);
				parts.push(`=== ${name} ===\n${trimmed}`);
				total += trimmed.length;
			}
			return parts;
		} catch {
			return [];
		}
	}

	private async readWorkspaceFile(rel: string): Promise<{ path: string; content: string } | null> {
		const folders = vscode.workspace.workspaceFolders;
		if (!folders || folders.length === 0) {
			return null;
		}
		const uri = vscode.Uri.joinPath(folders[0].uri, rel);
		const content = await this.readFile(uri);
		return content ? { path: uri.fsPath, content } : null;
	}

	private async readFile(uri: vscode.Uri): Promise<string | null> {
		try {
			const bytes = await vscode.workspace.fs.readFile(uri);
			return new TextDecoder('utf-8').decode(bytes);
		} catch {
			return null;
		}
	}

	private async buildTree(uri: vscode.Uri, depth: number, maxDepth: number): Promise<string> {
		if (depth > maxDepth) {
			return '';
		}
		let entries: [string, vscode.FileType][];
		try {
			entries = await vscode.workspace.fs.readDirectory(uri);
		} catch {
			return '';
		}
		const ignore = new Set(['node_modules', '.git', 'dist', 'out', '.vscode-test', 'build']);
		const lines: string[] = [];
		for (const [name, type] of entries) {
			if (ignore.has(name) || name.startsWith('.')) {
				continue;
			}
			const indent = '  '.repeat(depth);
			if (type === vscode.FileType.Directory) {
				lines.push(`${indent}${name}/`);
				const sub = await this.buildTree(vscode.Uri.joinPath(uri, name), depth + 1, maxDepth);
				if (sub) {
					lines.push(sub);
				}
			} else {
				lines.push(`${indent}${name}`);
			}
		}
		return lines.join('\n');
	}

	/** Wrap a single blob (config/architecture topics) as a one-segment context. */
	private singleSegmentContext(label: string, content: string, sourceFile?: string): GatheredContext {
		return { label, segments: [{ label, content, sourceFile, baseLine: 0 }] };
	}

	/**
	 * Build a segment, applying truncation so it fits the per-segment budget.
	 * When a focus range is supplied (e.g. an AI insertion) the kept window is
	 * centered on the focus rather than the file head, so the lines the learner
	 * actually needs to understand are never the ones that get cut.
	 *
	 * @param fileFocus file-relative (absolute editor) lines to center on.
	 */
	private makeSegment(
		label: string,
		content: string,
		sourceFile: string | undefined,
		baseLine: number,
		fileFocus?: { start: number; end: number }
	): GatheredSegment {
		const lineCount = content.split('\n').length;
		// Convert file-relative focus to content-relative (1-indexed inclusive), clamped.
		let focus: LineRange | undefined;
		if (fileFocus) {
			const start = Math.max(1, fileFocus.start - baseLine + 1);
			const end = Math.min(lineCount, Math.max(start, fileFocus.end - baseLine + 1));
			focus = { start, end };
		}

		if (content.length <= MAX_FILE_BYTES) {
			return { label, content, sourceFile, baseLine, focusRange: focus };
		}

		if (focus) {
			const win = windowAroundFocus(content, focus, MAX_FILE_BYTES);
			return {
				label,
				content: win.content,
				sourceFile,
				baseLine: baseLine + win.lineOffset,
				focusRange: win.focusRange,
			};
		}

		return {
			label,
			content: truncateAtLineBoundary(content, MAX_FILE_BYTES),
			sourceFile,
			baseLine,
			focusRange: undefined,
		};
	}

	private truncate(s: string, max: number): string {
		if (s.length <= max) {
			return s;
		}
		return s.slice(0, max) + `\n\n... [truncated, ${s.length - max} more chars]`;
	}
}

/** Normalize a path for set membership comparisons (case-insensitive, forward slashes). */
function normalizePath(p: string): string {
	return p.replace(/\\/g, '/').toLowerCase();
}

/** Build a GatheredContext from one file segment, splitting it into region segments when it's big enough that a single shared chunk would make every lesson repeat. */
function regionContext(seg: GatheredSegment): GatheredContext {
	const regions = splitIntoRegions(seg, MAX_TOUR_SEGMENTS);
	if (regions.length <= 1) {
		return { label: seg.label, segments: [seg] };
	}
	const base = seg.sourceFile ? path.basename(seg.sourceFile) : seg.label;
	return { label: `${base} · ${regions.length} parts`, segments: regions };
}

/**
 * Split one file segment into up to `maxRegions` line-aligned regions so a
 * module covers DIFFERENT PARTS of the file across its lessons instead of
 * re-quizzing one spot. Returns `[seg]` unchanged when the file is too small to
 * be worth partitioning, or when it carries a focusRange (an AI insertion we
 * deliberately want every question to center on).
 */
export function splitIntoRegions(seg: GatheredSegment, maxRegions: number): GatheredSegment[] {
	if (seg.focusRange) {
		return [seg];
	}
	const lines = seg.content.split('\n');
	// Small files: one focused lesson over the whole thing reads better than slivers.
	if (seg.content.length < 2500 || lines.length < 40) {
		return [seg];
	}
	const regions = Math.min(maxRegions, seg.content.length < 6000 ? 3 : 4);
	if (regions < 2) {
		return [seg];
	}
	const per = Math.ceil(lines.length / regions);
	const out: GatheredSegment[] = [];
	for (let i = 0; i < lines.length; i += per) {
		const end = Math.min(lines.length, i + per);
		const chunk = lines.slice(i, end).join('\n');
		if (chunk.trim().length < 40) {
			continue;
		}
		const base = seg.sourceFile ? path.basename(seg.sourceFile) : seg.label;
		out.push({
			label: `${base} · lines ${seg.baseLine + i + 1}-${seg.baseLine + end}`,
			content: chunk,
			sourceFile: seg.sourceFile,
			baseLine: seg.baseLine + i,
			focusRange: undefined,
		});
	}
	return out.length >= 2 ? out : [seg];
}

/**
 * Keep a window of lines centered on `focus` (1-indexed, content-relative) that
 * fits within `maxBytes`, expanding outward symmetrically. Returns the new
 * content, how many leading lines were dropped (lineOffset, to adjust baseLine),
 * and the focus range remapped into the new content's coordinates.
 */
export function windowAroundFocus(
	content: string,
	focus: LineRange,
	maxBytes: number
): { content: string; lineOffset: number; focusRange: LineRange } {
	const lines = content.split('\n');
	const fs = Math.max(0, focus.start - 1); // 0-indexed inclusive
	const fe = Math.min(lines.length - 1, focus.end - 1);

	let lo = fs;
	let hi = fe;
	let size = lines.slice(lo, hi + 1).join('\n').length;

	// Grow outward one line at a time, alternating sides, until the budget is hit.
	let grewBelow = true;
	let grewAbove = true;
	while (size < maxBytes && (grewAbove || grewBelow)) {
		grewAbove = false;
		grewBelow = false;
		if (lo > 0) {
			const candidate = size + lines[lo - 1].length + 1;
			if (candidate <= maxBytes) {
				lo--;
				size = candidate;
				grewAbove = true;
			}
		}
		if (hi < lines.length - 1) {
			const candidate = size + lines[hi + 1].length + 1;
			if (candidate <= maxBytes) {
				hi++;
				size = candidate;
				grewBelow = true;
			}
		}
	}

	let kept = lines.slice(lo, hi + 1);
	let prefix = '';
	let suffix = '';
	if (lo > 0) {
		prefix = `... [${lo} earlier line${lo === 1 ? '' : 's'} omitted]\n`;
	}
	if (hi < lines.length - 1) {
		const rest = lines.length - 1 - hi;
		suffix = `\n... [${rest} later line${rest === 1 ? '' : 's'} omitted]`;
	}
	// The omission notes don't shift code line numbers because they're prepended/
	// appended as separate strings; the kept code still starts at `lo`.
	const body = kept.join('\n');
	return {
		content: prefix + body + suffix,
		lineOffset: lo,
		// focus remaps into kept-code coordinates; +1 line if we added a prefix note.
		focusRange: {
			start: focus.start - lo + (prefix ? 1 : 0),
			end: focus.end - lo + (prefix ? 1 : 0),
		},
	};
}

/** Truncate to maxBytes but snap back to the last full line so we never cut mid-statement. */
export function truncateAtLineBoundary(s: string, maxBytes: number): string {
	if (s.length <= maxBytes) {
		return s;
	}
	let cut = s.lastIndexOf('\n', maxBytes);
	if (cut < maxBytes * 0.5) {
		// No newline anywhere near the budget (minified?) — hard cut.
		cut = maxBytes;
	}
	const omitted = s.length - cut;
	return s.slice(0, cut) + `\n\n... [truncated, ${omitted} more chars]`;
}
