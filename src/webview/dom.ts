type Child = Node | string | false | null | undefined;
type Props = { class?: string; onclick?: () => void; [attribute: string]: unknown };

/** Makes an element. Text always goes in as text, so nothing from the notes or the AI can become part of the page. */
export function h<K extends keyof HTMLElementTagNameMap>(tag: K, props: Props = {}, ...children: Child[]): HTMLElementTagNameMap[K] {
	const element = document.createElement(tag);
	for (const [name, value] of Object.entries(props)) {
		if (typeof value === 'function') {
			element.addEventListener(name.slice(2), value as EventListener);
		} else if (value !== undefined && value !== false) {
			element.setAttribute(name, value === true ? '' : String(value));
		}
	}
	element.append(...children.filter((child): child is Node | string => Boolean(child)));
	return element;
}

const SVG = 'http://www.w3.org/2000/svg';

/** Pixels as an SVG, one rectangle for each run of the same colour. */
export function pixels(rows: string[], palette: Record<string, string>, size: number): SVGSVGElement {
	const width = rows[0]!.length;
	const svg = document.createElementNS(SVG, 'svg');
	svg.setAttribute('viewBox', `0 0 ${width} ${rows.length}`);
	svg.setAttribute('width', String(width * size));
	svg.setAttribute('height', String(rows.length * size));
	svg.setAttribute('shape-rendering', 'crispEdges');
	svg.setAttribute('aria-hidden', 'true');
	rows.forEach((row, y) => {
		for (const run of row.matchAll(/(.)\1*/g)) {
			const fill = palette[run[1]!];
			if (fill) {
				const rect = document.createElementNS(SVG, 'rect');
				Object.entries({ x: run.index, y, width: run[0].length, height: 1, fill }).forEach(([name, value]) => rect.setAttribute(name, String(value)));
				svg.append(rect);
			}
		}
	});
	return svg;
}
