// The only file that touches the person's project. It writes the notes and the file that hides them from git, nothing else.
import { constants } from 'node:fs';
import { lstat, mkdir, open, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const FOLDER = '.vibe-check';
export const NOTES = 'journey.md';
export const IGNORE = '.gitignore';
export type NoteFile = typeof NOTES | typeof IGNORE;

const APP_FILES = ['README.md', 'readme.md', 'package.json', 'pyproject.toml', 'Cargo.toml', 'pubspec.yaml', 'index.html'];
const MAX_NOTES = 1024 * 1024;

export interface ProjectFiles {
	/** Text of the file, or null when it does not exist. */
	read(file: NoteFile): Promise<string | null>;
	/** Writes only while the file still holds `expected`. Answers false when something else changed it. */
	write(file: NoteFile, text: string, expected: string | null): Promise<boolean>;
	changedAt(file: NoteFile): Promise<number>;
	hasApp(): Promise<boolean>;
	/** The start of the README, the package file and index.html. */
	facts(): Promise<string>;
}

const isMissing = (error: unknown) => (error as NodeJS.ErrnoException).code === 'ENOENT';

export class Project implements ProjectFiles {
	constructor(readonly root: string) {}

	private async path(file: NoteFile): Promise<string> {
		const folder = join(this.root, FOLDER);
		// A downloaded project could hold a link here that points at a file somewhere else on this computer.
		for (const path of [folder, join(folder, file)]) {
			const found = await lstat(path).catch((error) => {
				if (isMissing(error)) {
					return null;
				}
				throw error;
			});
			if (found?.isSymbolicLink()) {
				throw new Error(`${path} is a link, so it is left alone.`);
			}
		}
		return join(folder, file);
	}

	async read(file: NoteFile): Promise<string | null> {
		const path = await this.path(file);
		try {
			if ((await lstat(path)).size > MAX_NOTES) {
				throw new Error('The notes are too big to read.');
			}
			return await readFile(path, 'utf8');
		} catch (error) {
			if (isMissing(error)) {
				return null;
			}
			throw error;
		}
	}

	async write(file: NoteFile, text: string, expected: string | null): Promise<boolean> {
		const path = await this.path(file);
		if ((await this.read(file)) !== expected) {
			return false;
		}
		await mkdir(join(this.root, FOLDER), { recursive: true });
		try {
			await writeFile(path, text, { encoding: 'utf8', flag: expected === null ? 'wx' : 'w' });
		} catch (error) {
			if ((error as NodeJS.ErrnoException).code === 'EEXIST') {
				return false;
			}
			throw error;
		}
		return true;
	}

	async changedAt(file: NoteFile): Promise<number> {
		return (await lstat(await this.path(file)).catch(() => null))?.mtimeMs ?? 0;
	}

	async hasApp(): Promise<boolean> {
		const found = await Promise.all(APP_FILES.map((file) => lstat(join(this.root, file)).then((one) => one.isFile(), () => false)));
		return found.some(Boolean);
	}

	async facts(): Promise<string> {
		const parts: string[] = [];
		for (const file of APP_FILES) {
			const text = await this.start(file);
			// On Windows README.md and readme.md are the same file.
			if (text && !parts.some((part) => part.includes(text.slice(0, 200)))) {
				parts.push(`--- ${file}\n${text}`);
			}
		}
		return parts.join('\n\n').slice(0, 12_000);
	}

	/** A file that cannot be read, or a huge one, must not stop the person from getting a step. */
	private async start(file: string): Promise<string> {
		const path = join(this.root, file);
		try {
			if (!(await lstat(path)).isFile()) {
				return '';
			}
			const handle = await open(path, constants.O_RDONLY);
			try {
				const { bytesRead, buffer } = await handle.read(Buffer.alloc(20_000), 0, 20_000, 0);
				return buffer.toString('utf8', 0, bytesRead).slice(0, 5000);
			} finally {
				await handle.close();
			}
		} catch {
			return '';
		}
	}
}
