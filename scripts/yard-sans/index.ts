import { newProject, replaceGlyphs, serializeProject } from '../../src/model.ts';
import { digits } from './digits.ts';
import { hiragana } from './hiragana.ts';
import { kanji } from './kanji.ts';
import { katakana } from './katakana.ts';
import { latin } from './latin.ts';
import { variations } from './marks.ts';
import { advance } from './metrics.ts';
import type { Outline } from './outline.ts';
import { punctuation, symbols } from './symbols.ts';

// The original drawings are independent of both the installed fonts and the
// user's working project. Construct the same editable data that FontYard uses.
export function yardSans() {
  const project = newProject('Yard Sans');
  project.settings.strokeWidth = 3.12;
  const blanks = new Map<string, Outline>([[' ', []], ['\u00a0', []], ['\u3000', []]]);
  const sets = [
    blanks, latin(), digits(), symbols(), punctuation(),
    variations(hiragana(), true), variations(katakana()), kanji(),
  ];
  const chars = new Set<string>();
  const glyphs = sets.flatMap(set => Array.from(set, ([char, paths]) => {
    if ([...char].length !== 1 || chars.has(char)) throw Error('Invalid or repeated glyph ' + char);
    chars.add(char);
    // Keeping counters last also makes them individually selectable in the studio.
    const ordered = paths.toSorted((a, b) => Number(a.kind === 'cutout') - Number(b.kind === 'cutout'));
    return { codePoint: char.codePointAt(0)!, advance: advance(char), paths: ordered };
  }));
  return replaceGlyphs(project, glyphs);
}

// Print the original master without writing to the active project.
if (import.meta.main) process.stdout.write(serializeProject(yardSans()));
