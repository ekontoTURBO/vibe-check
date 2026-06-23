import test from 'node:test';
import assert from 'node:assert/strict';

import { TeacherProvider, deriveRangeFromCode } from '../TeacherProvider';
import { windowAroundFocus, truncateAtLineBoundary, splitIntoRegions } from '../ContextGatherer';
import type { GatheredSegment } from '../ContextGatherer';
import type { LLMService } from '../LLMService';
import type { Module, ModuleLesson, ModuleSegment } from '../types';

/** Fake LLM returning a canned string, capturing the last call's prompts. */
function teacher(raw: string): { provider: TeacherProvider; last: () => { system: string; user: string } } {
	let captured = { system: '', user: '' };
	const llm = {
		complete: async (opts: { system: string; user: string }) => {
			captured = { system: opts.system, user: opts.user };
			return raw;
		},
	} as unknown as LLMService;
	return { provider: new TeacherProvider(llm), last: () => captured };
}

function mc(prompt: string, lineRange = { start: 1, end: 3 }) {
	return {
		type: 'multiple-choice',
		prompt,
		options: ['alpha', 'beta', 'gamma', 'delta'],
		correctIndex: 0,
		explanation: 'because.',
		lineRange,
	};
}

function seg(over: Partial<ModuleSegment>): ModuleSegment {
	return { label: 'f.ts', content: 'a\nb\nc\nd\ne', baseLine: 0, ...over };
}

function moduleWith(segments: ModuleSegment[], lessons: ModuleLesson[]): Module {
	return {
		id: 'm1',
		title: 'M',
		topic: 'code',
		track: 'beginner',
		lessons,
		segments,
		context: segments[0].content,
		contextLabel: segments[0].label,
		sourceFile: segments[0].sourceFile,
		baseLine: segments[0].baseLine,
		createdAt: 0,
		questionsPerLesson: 3,
	};
}

/* ===================== Focus-aware windowing ===================== */

test('windowAroundFocus keeps the focus block when it sits past the byte budget', () => {
	const lines = Array.from({ length: 200 }, (_, i) => `line ${i}`);
	const content = lines.join('\n');
	// Focus is content-relative 1-indexed; line index 190 == "line 190".
	const focus = { start: 191, end: 193 };
	const out = windowAroundFocus(content, focus, 200);

	assert.ok(out.content.length <= 260, 'window respects the budget (plus omission notes)');
	assert.ok(out.content.includes('line 191'), 'the focus line survives');
	assert.ok(out.lineOffset > 0, 'leading lines were dropped');
	// The remapped focus must point back at the original focus line inside the window.
	const windowedLines = out.content.split('\n');
	assert.equal(windowedLines[out.focusRange.start - 1], 'line 190');
});

test('windowAroundFocus is a no-op shape when content already fits', () => {
	const content = 'one\ntwo\nthree';
	const out = windowAroundFocus(content, { start: 2, end: 2 }, 10_000);
	assert.equal(out.lineOffset, 0);
	assert.equal(out.focusRange.start, 2);
});

test('truncateAtLineBoundary never cuts mid-line', () => {
	const content = Array.from({ length: 50 }, (_, i) => `the line number ${i} here`).join('\n');
	const out = truncateAtLineBoundary(content, 120);
	assert.ok(out.includes('truncated'), 'adds a truncation note');
	const kept = out.slice(0, out.indexOf('\n\n... [truncated'));
	assert.ok(content.startsWith(kept), 'kept text is a real prefix of the original');
	assert.equal(content[kept.length], '\n', 'cut lands on a line boundary');
});

/* ===================== Single-file region split ===================== */

test('splitIntoRegions partitions a big file into non-overlapping, line-mapped parts', () => {
	const lines = Array.from({ length: 200 }, (_, i) => `const v${i} = compute(${i});`);
	const seg: GatheredSegment = {
		label: 'big.ts',
		content: lines.join('\n'),
		sourceFile: '/p/big.ts',
		baseLine: 0,
	};
	const regions = splitIntoRegions(seg, 5);
	assert.ok(regions.length >= 2, 'a big file is split into multiple regions');
	// Regions are contiguous and cover the file without gaps or overlap.
	let expectedBase = 0;
	for (const r of regions) {
		assert.equal(r.baseLine, expectedBase, 'each region starts where the previous ended');
		assert.equal(r.sourceFile, '/p/big.ts');
		expectedBase += r.content.split('\n').length;
	}
	assert.equal(expectedBase, lines.length, 'regions together cover every line exactly once');
});

test('splitIntoRegions leaves small files and focused segments whole', () => {
	const small: GatheredSegment = { label: 's.ts', content: 'a\nb\nc', baseLine: 0, sourceFile: '/s.ts' };
	assert.equal(splitIntoRegions(small, 5).length, 1);

	const big = Array.from({ length: 200 }, (_, i) => `line ${i} of code here`).join('\n');
	const focused: GatheredSegment = {
		label: 'f.ts',
		content: big,
		baseLine: 0,
		sourceFile: '/f.ts',
		focusRange: { start: 10, end: 14 },
	};
	assert.equal(splitIntoRegions(focused, 5).length, 1, 'a focused (AI-insertion) segment is never split');
});

/* ===================== Multi-file tour skeleton ===================== */

test('a multi-segment skeleton becomes a one-lesson-per-file tour', async () => {
	const skeleton = {
		title: 'Codebase Tour',
		lessons: [
			{ title: 'Parsing', objective: 'How parse.ts works' },
			{ title: 'Storage', objective: 'How store.ts works' },
			{ title: 'Views', objective: 'How view.ts works' },
		],
	};
	const segments: ModuleSegment[] = [
		seg({ label: 'parse.ts', sourceFile: '/p/parse.ts', content: 'function parse(){}' }),
		seg({ label: 'store.ts', sourceFile: '/p/store.ts', content: 'function store(){}' }),
		seg({ label: 'view.ts', sourceFile: '/p/view.ts', content: 'function view(){}' }),
	];
	const mod = await teacher(JSON.stringify(skeleton)).provider.generateModuleSkeleton({
		topic: 'code',
		track: 'beginner',
		segments,
	});

	assert.equal(mod.segments?.length, 3);
	assert.equal(mod.lessons.length, 3);
	assert.deepEqual(mod.lessons.map((l) => l.segmentIndex), [0, 1, 2]);
	assert.equal(mod.lessons[0].state, 'available');
	assert.equal(mod.lessons[2].state, 'locked');
	// Head mirror points at the first segment for backward-compat display.
	assert.equal(mod.context, 'function parse(){}');
});

/* ===================== Per-lesson segment scoping ===================== */

test('a lesson maps questions onto ITS segment (baseLine + sourceFile), not segment 0', async () => {
	const segments: ModuleSegment[] = [
		seg({ label: 'a.ts', sourceFile: '/a.ts', baseLine: 0, content: 'x\ny\nz' }),
		seg({ label: 'b.ts', sourceFile: '/b.ts', baseLine: 100, content: 'p\nq\nr\ns\nt' }),
	];
	const lesson: ModuleLesson = {
		id: 'l2',
		index: 1,
		title: 'B',
		objective: 'b',
		state: 'available',
		segmentIndex: 1,
	};
	const mod = moduleWith(segments, [lesson]);

	const raw = JSON.stringify({ questions: [mc('Q1', { start: 1, end: 3 }), mc('Q2', { start: 1, end: 3 })] });
	const qs = await teacher(raw).provider.generateLessonQuestions(mod, lesson);

	assert.equal(qs[0].sourceFile, '/b.ts', 'question is attributed to the lesson’s file');
	assert.equal(qs[0].lineRange?.start, 100, 'line range is offset by the segment baseLine');
	assert.equal(qs[0].lineRange?.end, 102);
});

test('lesson prompt carries the AI-insertion FOCUS hint when the segment has a focusRange', async () => {
	const segments: ModuleSegment[] = [
		seg({ label: 'a.ts', sourceFile: '/a.ts', baseLine: 0, content: 'l1\nl2\nl3\nl4\nl5', focusRange: { start: 2, end: 4 } }),
	];
	const lesson: ModuleLesson = { id: 'l1', index: 0, title: 'A', objective: 'a', state: 'available', segmentIndex: 0 };
	const mod = moduleWith(segments, [lesson]);

	const t = teacher(JSON.stringify({ questions: [mc('Q1'), mc('Q2')] }));
	await t.provider.generateLessonQuestions(mod, lesson);
	assert.match(t.last().system, /FOCUS: lines 2-4/);
});

/* ===================== Fill-blank highlight range ===================== */

test('deriveRangeFromCode locates the gap code inside the segment', () => {
	const content = ['function add(a, b) {', '  const sum = a + b;', '  return sum;', '}'].join('\n');
	const r = deriveRangeFromCode(content, 'function add(a, b) {\n  const sum = ', ';\n  return sum;');
	assert.ok(r, 'a range is derived');
	assert.equal(r!.start, 2, 'starts at the "const sum =" line (1-indexed)');
	assert.ok(r!.end - r!.start >= 2, 'spans at least 3 lines');
});

test('a fill-blank with no lineRange gets one derived from its code (so it highlights)', async () => {
	const content = ['function add(a, b) {', '  const sum = a + b;', '  return sum;', '}'].join('\n');
	const segments: ModuleSegment[] = [seg({ label: 'add.ts', sourceFile: '/add.ts', baseLine: 10, content })];
	const lesson: ModuleLesson = { id: 'l1', index: 0, title: 'A', objective: 'a', state: 'available', segmentIndex: 0 };
	const mod = moduleWith(segments, [lesson]);
	const fb = {
		type: 'fill-blank',
		prompt: 'complete it',
		codeBefore: 'function add(a, b) {\n  const sum = ',
		codeAfter: ';\n  return sum;\n}',
		options: ['a + b', 'a - b', 'a * b', 'a / b'],
		correctIndex: 0,
		explanation: 'sum is a+b',
		// no lineRange — the model omitted it
	};
	const raw = JSON.stringify({ questions: [fb, mc('Q2', { start: 1, end: 3 })] });
	const qs = await teacher(raw).provider.generateLessonQuestions(mod, lesson);
	const fbQ = qs.find((q) => q.type === 'fill-blank');
	assert.ok(fbQ?.lineRange, 'the fill-blank ended up with a line range to highlight');
	// "const sum =" is content line 2 → editor line baseLine(10) + (2-1) = 11.
	assert.equal(fbQ!.lineRange!.start, 11);
});

test('a fill-blank with a WRONG model lineRange is corrected to where its code actually is', async () => {
	// Mirrors the reported bug: model says L1-3 (the __init__) for a question whose
	// gap code lives further down in fetch_all. The derived range must win.
	const content = [
		'def __init__(self):', // 1
		'    self.x = 0', // 2
		'    self.y = 0', // 3
		'', // 4
		'def fetch_all(self):', // 5
		'    out = {}', // 6
		'    for k in self.d:', // 7
		'        out[k] = self.d[k]', // 8
		'    return out', // 9
	].join('\n');
	const segments: ModuleSegment[] = [seg({ label: 'm.py', sourceFile: '/m.py', baseLine: 0, content })];
	const lesson: ModuleLesson = { id: 'l1', index: 0, title: 'A', objective: 'a', state: 'available', segmentIndex: 0 };
	const mod = moduleWith(segments, [lesson]);
	const fb = {
		type: 'fill-blank',
		prompt: 'fetch',
		codeBefore: 'def fetch_all(self):\n    out = {}\n    for k in self.d:\n        out[k] = ',
		codeAfter: '\n    return out',
		options: ['self.d[k]', 'self.d', 'k', 'out'],
		correctIndex: 0,
		explanation: 'x',
		lineRange: { start: 1, end: 3 }, // WRONG — points at __init__
	};
	const raw = JSON.stringify({ questions: [fb, mc('Q2', { start: 5, end: 7 })] });
	const qs = await teacher(raw).provider.generateLessonQuestions(mod, lesson);
	const fbQ = qs.find((q) => q.type === 'fill-blank');
	// Anchor "out[k] =" is content line 8 → range moves off the __init__ (lines 1-3).
	assert.ok((fbQ!.lineRange!.start ?? 0) >= 4, 'highlight moved off __init__ to the fetch_all body');
});

test('legacy segment-less module still generates questions from module.context', async () => {
	const mod: Module = {
		id: 'm1',
		title: 'Legacy',
		topic: 'code',
		track: 'beginner',
		lessons: [],
		context: 'function add(a,b){return a+b;}',
		contextLabel: 'old.ts',
		sourceFile: '/old.ts',
		baseLine: 5,
		createdAt: 0,
		questionsPerLesson: 3,
	};
	const lesson: ModuleLesson = { id: 'l1', index: 0, title: 'A', objective: 'a', state: 'available' };
	const raw = JSON.stringify({ questions: [mc('Q1'), mc('Q2')] });
	const qs = await teacher(raw).provider.generateLessonQuestions(mod, lesson);
	assert.equal(qs.length, 2);
	assert.equal(qs[0].sourceFile, '/old.ts');
	assert.equal(qs[0].lineRange?.start, 5, 'legacy baseLine still applied');
});
