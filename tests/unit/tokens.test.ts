import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const css = readFileSync(new URL('../../src/styles/tokens.css', import.meta.url), 'utf8');

type Rgba = [r: number, g: number, b: number, a: number];

/** Reads `#rrggbb` or `rgb(r g b / a)`. */
function parse(value: string): Rgba | undefined {
  const hex = /^#([0-9a-f]{6})$/i.exec(value);
  if (hex) {
    const n = parseInt(hex[1] as string, 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255, 1];
  }
  const rgb = /^rgb\(\s*(\d+)\s+(\d+)\s+(\d+)\s*(?:\/\s*([\d.]+))?\s*\)$/i.exec(value);
  if (rgb) return [Number(rgb[1]), Number(rgb[2]), Number(rgb[3]), Number(rgb[4] ?? 1)];
  return undefined;
}

/** Collects single-colour `--name: value` declarations from one CSS block. */
function colours(block: string): Record<string, Rgba> {
  const found: Record<string, Rgba> = {};
  for (const match of block.matchAll(/(--[a-z-]+):\s*(#[0-9a-f]{6}|rgb\([^)]*\))\s*;/gi)) {
    const value = parse(match[2] as string);
    if (value) found[match[1] as string] = value;
  }
  return found;
}

function block(selector: string): string {
  const start = css.indexOf(selector);
  if (start === -1) throw new Error(`Missing ${selector} in tokens.css`);
  const open = css.indexOf('{', start);
  const close = css.indexOf('}', open);
  return css.slice(open + 1, close);
}

const dark = colours(block(':root {'));
const light = { ...dark, ...colours(block(":root[data-theme='light']")) };

/** Paints `top` over an opaque `bottom`. */
function over(top: Rgba, bottom: Rgba): Rgba {
  const a = top[3];
  return [
    top[0] * a + bottom[0] * (1 - a),
    top[1] * a + bottom[1] * (1 - a),
    top[2] * a + bottom[2] * (1 - a),
    1,
  ];
}

function luminance([r, g, b]: Rgba): number {
  const [lr, lg, lb] = [r, g, b].map((c) => {
    const v = c / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * lr + 0.7152 * lg + 0.0722 * lb;
}

function contrast(a: Rgba, b: Rgba): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

/**
 * Where text really sits: see-through glass is painted over the page (and a
 * glass panel can sit inside another), so each background is the stack of
 * layers down to the opaque page.
 */
const BACKGROUNDS: Record<string, string[]> = {
  page: ['--surface'],
  glass: ['--surface-raised', '--surface'],
  'glass in glass': ['--surface-raised', '--surface-raised', '--surface'],
  solid: ['--surface-solid'],
  float: ['--surface-float', '--surface'],
  'brand-soft on glass': ['--brand-soft', '--surface-raised', '--surface'],
};

function paint(theme: Record<string, Rgba>, layers: string[]): Rgba {
  const stack = layers.map((name) => {
    const value = theme[name];
    if (!value) throw new Error(`Missing ${name}`);
    return value;
  });
  let result = stack[stack.length - 1] as Rgba;
  for (let i = stack.length - 2; i >= 0; i -= 1) result = over(stack[i] as Rgba, result);
  return result;
}

const TEXTS = ['--ink', '--ink-muted', '--brand', '--danger'] as const;

// Text on fills.
const FILL_PAIRS: [text: string, background: string][] = [
  ['--on-brand', '--brand'],
  ['--on-accent', '--accent'],
  // The "Delete my account" button.
  ['--on-brand', '--danger'],
];

/** The two ends of --brand-fill, the main button gradient. */
function gradientStops(selector: string): Rgba[] {
  const match = /--brand-fill:\s*linear-gradient\(([^;]*)\);/.exec(block(selector));
  if (!match) throw new Error(`Missing --brand-fill in ${selector}`);
  return [...(match[1] as string).matchAll(/#[0-9a-f]{6}/gi)].map((m) => parse(m[0]) as Rgba);
}

describe('design tokens (Aýna glass look)', () => {
  it('make dark the default and light an explicit choice', () => {
    expect(block(':root {')).toContain('color-scheme: dark');
    expect(block(":root[data-theme='light']")).toContain('color-scheme: light');
    expect(css).not.toContain('prefers-color-scheme');
  });

  it('keep the logo flag coral and the pages leaf green in both themes', () => {
    expect(dark['--logo-flag']).toEqual(parse('#e4775a'));
    expect(light['--logo-flag']).toEqual(parse('#e4775a'));
    expect(light['--logo-leaf']).toEqual(dark['--logo-leaf']);
  });

  for (const [name, theme, selector] of [
    ['dark', dark, ':root {'],
    ['light', light, ":root[data-theme='light']"],
  ] as const) {
    for (const [where, layers] of Object.entries(BACKGROUNDS)) {
      it.each(TEXTS)(`${name}: %s on ${where} reaches 4.5:1`, (text) => {
        const background = paint(theme, layers);
        const ratio = contrast(theme[text] as Rgba, background);
        expect(ratio).toBeGreaterThanOrEqual(4.5);
      });
    }
    it.each(FILL_PAIRS)(`${name}: %s on %s reaches 4.5:1`, (text, background) => {
      expect(contrast(theme[text] as Rgba, theme[background] as Rgba)).toBeGreaterThanOrEqual(4.5);
    });
    it(`${name}: --on-brand reaches 4.5:1 on both ends of the button gradient`, () => {
      const stops = gradientStops(selector);
      expect(stops).toHaveLength(2);
      for (const stop of stops) {
        expect(contrast(theme['--on-brand'] as Rgba, stop)).toBeGreaterThanOrEqual(4.5);
      }
    });
  }
});
