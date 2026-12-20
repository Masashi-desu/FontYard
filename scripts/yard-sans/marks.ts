import { draw, oval, transform, type Outline } from './outline.ts';

// A pair of rising cuts, slightly staggered and with a broad flat foot.
const dakuten = draw('22.23 2.34 L24.13 1.53 L27.04 5.87 L24.94 6.67 | 26.51 1.17 L28.4 0.36 L31.3 4.7 L29.2 5.5');
const handakuten = [oval(27.52, 3.76, 3.34), oval(27.52, 3.76, 1.56, 1.56, true)];
const clearance: Record<string, number> = {
  ほ: 6.76, チ: 6.25, て: 5.32, ソ: 5.32, テ: 5.32, き: 4.94, く: 4.94,
};

export function variations(base: Map<string, Outline>, hira = false) {
  const letters = new Map(base);
  const small = hira ? 'あいうえおやゆよつわかけ' : 'アイウエオヤユヨツワカケ';
  const smallForms = hira ? 'ぁぃぅぇぉゃゅょっゎゕゖ' : 'ァィゥェォャュョッヮヵヶ';
  [...small].forEach((ch, i) => {
    const scale = 'つツ'.includes(ch) ? .79 : .755;
    letters.set(smallForms[i], transform(base.get(ch)!, scale, scale, 16 * (1 - scale), 28.75 * (1 - scale)));
  });
  for (const [ch, body] of base) {
    for (const [mark, accent] of [['\u3099', dakuten], ['\u309a', handakuten]] as const) {
      const voiced = (ch + mark).normalize('NFC');
      if (voiced.length !== 1 || 'ヷヸヹヺ'.includes(voiced)) continue;
      // The upper right space is designed individually for kana with a high shoulder.
      const tall = 'ウカキクケコサスセタツハヒフホうかけこさすせそたちつとはひふ'.includes(ch);
      const rise = clearance[ch] ?? (tall ? 4.46 : 2.55);
      const paths = transform(body, .931, 1 - rise / 29, .41, rise);
      letters.set(voiced, [...paths, ...accent]);
    }
  }
  // The stem of ヴ is independent of the marks and can reach above the roof.
  if (!hira) letters.set('ヴ', [...draw('13.76 3.12 H16.64 V9.25 H26.02 L27.31 10.54 q26.73 18.44 22.88 22.88 q18.53 27.93 10.3 29.42 L9.08 27.11 q16.31 25.56 19.94 21.69 q23.53 17.76 24.23 11.77 H6.19 V18.26 H3.48 V9.25 H13.76'), ...dakuten]);
  return letters;
}
