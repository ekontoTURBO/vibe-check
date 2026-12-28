// Draws media/glitch.svg, the one-colour Glitch in the activity bar. The editor colours it itself.
import { writeFileSync } from 'node:fs';

const rows = ['....##....', '.########.', '.#......#.', '.#..##..#.', '.#..##..#.', '.#......#.', '.########.', '.###..###.', '.########.'];
const size = 24 / 11;
const squares = rows.flatMap((row, y) => [...row.matchAll(/#+/g)].map((run) => `<rect x="${((run.index + 0.5) * size).toFixed(2)}" y="${((y + 1) * size).toFixed(2)}" width="${(run[0].length * size + 0.05).toFixed(2)}" height="${(size + 0.05).toFixed(2)}"/>`));
writeFileSync(new URL('../media/glitch.svg', import.meta.url), `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="#fff" shape-rendering="crispEdges">${squares.join('')}</svg>\n`);
