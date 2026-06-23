import type { Card } from 'ts-fsrs';

export type Track = 'beginner' | 'intermediate' | 'expert';
export const TRACKS: Track[] = ['beginner', 'intermediate', 'expert'];

export type Topic = 'code' | 'infrastructure' | 'tools' | 'architecture' | 'security';
export const TOPICS: Topic[] = ['code', 'infrastructure', 'tools', 'architecture', 'security'];

export type Environment = 'antigravity' | 'vscode';

export type LessonState = 'locked' | 'available' | 'completed';

export interface LineRange {
	start: number;
	end: number;
}

export interface BaseQuestion {
	id: string;
	prompt: string;
	explanation: string;
	track: Track;
	topic: Topic;
	moduleId: string;
	lessonId: string;
	sourceFile?: string;
	lineRange?: LineRange;
	/** Inline code snippet shown alongside the question (sliced from module context using context-relative range). */
	codeSnippet?: string;
	createdAt: number;
}

export interface MultipleChoiceQuestion extends BaseQuestion {
	type: 'multiple-choice';
	options: string[];
	correctIndex: number;
}

export interface CodeOrderQuestion extends BaseQuestion {
	type: 'code-order';
	correctSequence: string[];
}

export interface FillBlankQuestion extends BaseQuestion {
	type: 'fill-blank';
	codeBefore: string;
	codeAfter: string;
	options: string[];
	correctIndex: number;
}

export type Question = MultipleChoiceQuestion | CodeOrderQuestion | FillBlankQuestion;
export type QuestionType = Question['type'];

/**
 * A single chunk of code a module quizzes on. Multi-file "tour" modules carry
 * several segments (one per file); single-chunk modules carry one. Each lesson
 * targets exactly one segment via {@link ModuleLesson.segmentIndex}, so a
 * lesson's LLM call only ever ships its own segment — the module can span the
 * whole codebase while per-call token cost stays bounded.
 */
export interface ModuleSegment {
	label: string;
	content: string;
	sourceFile?: string;
	/** Editor line (0-indexed) of this segment's first line, for mapping question line ranges back to the file. */
	baseLine: number;
	/**
	 * Lines within this segment (1-indexed, content-relative) the questions
	 * should center on — e.g. the exact block an AI just inserted. The rest of
	 * the segment is context. Omitted when the whole segment is the subject.
	 */
	focusRange?: LineRange;
}

export interface ModuleLesson {
	id: string;
	index: number;
	title: string;
	objective: string;
	state: LessonState;
	/** Per-lesson topic. Defaults to module.topic when omitted (manual single-topic modules). */
	topic?: Topic;
	/** Index into {@link Module.segments} this lesson covers. Defaults to 0 (single-segment modules). */
	segmentIndex?: number;
	questions?: Question[];
	bestScore?: number;
}

export interface Module {
	id: string;
	title: string;
	/** Primary / display topic. For mixed modules, this is the first topic in the mix. */
	topic: Topic;
	track: Track;
	lessons: ModuleLesson[];
	/**
	 * Code this module covers, one entry per lesson-targetable chunk. The source
	 * of truth for question generation. Optional only for backward-compat:
	 * modules persisted before segments existed synthesize a single segment from
	 * the legacy {@link context}/{@link contextLabel}/{@link baseLine}/{@link sourceFile} fields.
	 */
	segments?: ModuleSegment[];
	/** @deprecated Use {@link segments}. Kept so pre-segment modules still load. */
	context: string;
	/** @deprecated Use {@link segments}. */
	contextLabel: string;
	/** @deprecated Use {@link segments}. */
	sourceFile?: string;
	/** @deprecated Use {@link segments}. */
	baseLine: number;
	createdAt: number;
	/** Lessons spanning multiple topics — set for auto-fired modules. */
	topicMix?: Topic[];
	/** Number of questions to generate per lesson (dynamic based on context size). */
	questionsPerLesson?: number;
}

export interface ModuleSummary {
	id: string;
	title: string;
	topic: Topic;
	track: Track;
	createdAt: number;
	lessons: Array<{
		index: number;
		title: string;
		state: LessonState;
		bestScore?: number;
	}>;
	completedCount: number;
	/** Distinct source files this module spans. >1 ⇒ a multi-file codebase tour. */
	fileCount?: number;
	/** Basename of the module's primary file, for the list subtitle (single-file modules). */
	primaryFile?: string;
}

export interface StoredCard {
	question: Question;
	card: Card;
}

/** Unified user-level progress — shared across all difficulty tracks. */
export interface UserProgress {
	xp: number;
	streak: number;
	lastReviewDate: string | null;
	totalAnswered: number;
	totalCorrect: number;
	dailyXp: number;
	dailyXpDate: string | null;
	/** Streak freezes — cover missed days. Earned 1 per 7-day streak milestone, capped at MAX_FREEZES. */
	freezesAvailable?: number;
}

export interface ProgressState {
	progress: UserProgress;
	activeTrack: Track;
}

export interface QuizSession {
	moduleId: string;
	lessonId: string;
	title: string;
	topic: Topic;
	track: Track;
	questions: Question[];
	currentIndex: number;
	startedAt: number;
	isReview: boolean;
}

export interface AgentArtifact {
	plan?: string;
	files?: string[];
	rationale?: string;
	timestamp: number;
}

export interface Capabilities {
	hasActiveEditor: boolean;
	hasWorkspaceFolder: boolean;
	hasPackageJson: boolean;
}

export type AnswerPayload =
	| { kind: 'multiple-choice'; choiceIndex: number }
	| { kind: 'code-order'; sequence: string[] }
	| { kind: 'fill-blank'; choiceIndex: number };
