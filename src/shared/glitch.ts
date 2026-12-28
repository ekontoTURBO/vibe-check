// Copied by scripts/sync-shared.mjs. Change it in vibe-check-next, not here.
// Glitch, the Vibe Check robot, drawn with half blocks: one character shows two pixels, one above the other.
import type { Mood } from './types'

export const PALETTE: Record<string, string> = {
  '0': '#1a1a1a', '1': '#ff77b8', '2': '#c84d8e', '3': '#ffffff', '4': '#1a1a1a', '5': '#ffd23f', '6': '#4ec9ff',
  '7': '#0a0a0a', '8': '#6fdc7a', '9': '#ff5a6a', a: '#ffb3d4', c: '#7a2851',
}

// Without the shadow under his feet: this way he is 8 rows tall, which is all the room there is above the prompt.
const BODY = [
  '.......55.......', '.......55.......', '.......00.......', '......0550......', '.000000000000...', '.0aaaaaaaaaa0c..',
  '.0066666666600c.', '.0066666666600c7', '.0066666666600c.', '.0066666666600c7', '.0066666666600c.', '.0066666666600c7',
  '.0a1111111112c7.', '.0111111111112c.', '.0c1111111111c7.', '.0cccccccccccc7.',
]

type Face = { light: string; eye: string[]; mouth: string[]; small: string[]; smile: string }

const FACES: Record<Mood, Face> = {
  idle: { light: '5', eye: ['...00...', '..0440..', '.044440.', '.043440.', '..0440..', '...00...'], mouth: ['........', '..0000..'], small: ['660066', '603006', '660066'], smile: '0000' },
  happy: { light: '8', eye: ['........', '........', '.0....0.', '00....00', '.000000.', '........'], mouth: ['.000000.', '.088880.'], small: ['666666', '606606', '660066'], smile: '0880' },
  sad: { light: '2', eye: ['.000000.', '0......0', '...00...', '..0440..', '...00...', '........'], mouth: ['..0000..', '.0....0.'], small: ['660066', '606606', '666666'], smile: '0000' },
  win: { light: '5', eye: ['...55...', '..5555..', '.555555.', '.555555.', '..5555..', '...55...'], mouth: ['.000000.', '.000000.'], small: ['665566', '555555', '656656'], smile: '0880' },
  load: { light: '6', eye: ['........', '00000000', '........', '00000000', '........', '00000000'], mouth: ['........', '..0000..'], small: ['600006', '666666', '600006'], smile: '0000' },
}

const put = (row: string, at: number, pixels: string) =>
  [...row].map((pixel, x) => { const over = pixels[x - at]; return over && over !== '.' ? over : pixel }).join('')

export function bigGlitch(mood: Mood) {
  const { light, eye, mouth } = FACES[mood]
  return BODY.map((row, y) => {
    if (y === 3) return put(row, 7, light + light)
    if (y >= 6 && y < 12) return put(row, 4, eye[y - 6] ?? '')
    if (y === 13 || y === 14) return put(row, 4, mouth[y - 13] ?? '')
    return row
  })
}

/** The same robot in 9 by 8 pixels: light, screen with one big eye, pink chin and mouth, shadow on the right. */
export function smallGlitch(mood: Mood) {
  const { light, small, smile } = FACES[mood]
  return [`...${light}${light}....`, 'aaaaaaaa.', ...small.map(line => `1${line}1c`), '11111111c', `11${smile}11c`, '11111111c']
}
