import { h } from '../dom';
import { glitch, pixelIcon, type IconKind } from '../pixelArt';
import { send } from '../api';
import type { Capabilities, Topic, ViewState } from '../types';

interface TopicEntry {
	id: Topic;
	icon: IconKind;
	label: string;
	desc: string;
	color: string;
}

const TOPICS: TopicEntry[] = [
	{ id: 'code', icon: 'code', label: 'CODE', desc: 'Active file + a short tour', color: 'var(--vc-pink)' },
	{ id: 'infrastructure', icon: 'cap', label: 'INFRASTRUCTURE', desc: 'package.json, configs, build', color: 'var(--vc-cyan)' },
	{ id: 'tools', icon: 'star', label: 'TOOLS', desc: 'Deps, scripts, what they do', color: 'var(--vc-gold)' },
	{ id: 'architecture', icon: 'cap', label: 'ARCHITECTURE', desc: 'Directory tree & boundaries', color: 'var(--vc-green)' },
	{ id: 'security', icon: 'lock', label: 'SECURITY', desc: 'Injection, validation gaps', color: 'var(--vc-red)' },
];

interface ScopeEntry {
	icon: IconKind;
	label: string;
	desc: string;
	color: string;
	send: () => void;
}

const SCOPES: ScopeEntry[] = [
	{
		icon: 'star',
		label: 'TOUR CODEBASE',
		desc: 'Quiz across several files, one per lesson',
		color: 'var(--vc-green)',
		send: () => send({ type: 'newModule', topic: 'code', scope: 'tour' }),
	},
	{
		icon: 'code',
		label: 'PICK A FILE…',
		desc: 'Choose one file to quiz on',
		color: 'var(--vc-cyan)',
		send: () => send({ type: 'pickFileModule' }),
	},
];

function isAvailable(t: Topic, caps: Capabilities): boolean {
	switch (t) {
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

export function renderPicker(state: ViewState): HTMLElement {
	const caps = state.capabilities;

	const head = h(
		'div',
		{ className: 'vc-picker__head' },
		glitch('think', 3),
		h(
			'div',
			{ className: 'col grow' },
			h('div', { className: 'vc-picker__title' }, 'NEW MODULE'),
			h('div', { className: 'vc-picker__sub' }, 'What do you want to learn?')
		),
		h(
			'button',
			{
				className: 'vc-picker__close',
				on: { click: () => send({ type: 'closePicker' }) },
			},
			'✕'
		)
	);

	// Scope rows — code-only ways to aim a module across the codebase or at one
	// chosen file. Only meaningful with a workspace open.
	const scopeRows = caps.hasWorkspaceFolder
		? SCOPES.map((s) =>
				h(
					'button',
					{
						className: 'vc-picker__row',
						style: {
							boxShadow: `inset 4px 0 0 0 ${s.color}, inset 0 0 0 1px var(--vc-line)`,
						},
						on: { click: () => s.send() },
					},
					h(
						'div',
						{ className: 'vc-picker__icon', style: { color: s.color } },
						pixelIcon(s.icon, { scale: 2, color: s.color })
					),
					h(
						'div',
						{ className: 'vc-picker__body' },
						h('div', { className: 'vc-picker__label', style: { color: s.color } }, s.label),
						h('div', { className: 'vc-picker__desc' }, s.desc)
					),
					h('span', { className: 'vc-picker__chev' }, '▶')
				)
		  )
		: [];

	const rows = h(
		'div',
		{ className: 'vc-picker__rows' },
		...scopeRows,
		TOPICS.map((t) => {
			const available = isAvailable(t.id, caps);
			return h(
				'button',
				{
					className: 'vc-picker__row',
					disabled: !available,
					style: {
						boxShadow: `inset 4px 0 0 0 ${t.color}, inset 0 0 0 1px var(--vc-line)`,
					},
					on: {
						click: () => {
							if (!available) {
								return;
							}
							send({ type: 'newModule', topic: t.id });
						},
					},
				},
				h(
					'div',
					{ className: 'vc-picker__icon', style: { color: t.color } },
					pixelIcon(t.icon, { scale: 2, color: t.color })
				),
				h(
					'div',
					{ className: 'vc-picker__body' },
					h('div', { className: 'vc-picker__label', style: { color: t.color } }, t.label),
					h(
						'div',
						{ className: 'vc-picker__desc' },
						available ? t.desc : `${t.desc} · unavailable`
					)
				),
				h('span', { className: 'vc-picker__chev' }, '▶')
			);
		})
	);

	return h('div', { className: 'vc-picker' }, head, rows);
}
