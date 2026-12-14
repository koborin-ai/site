import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';
import { mkdir, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { convert } from 'fontverter';
import subsetFont from 'subset-font';

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const appDir = path.join(scriptDir, '..');

export const WEIGHTS = [400, 500] as const;
export type FontWeight = (typeof WEIGHTS)[number];

const SOURCE_FILE: Record<FontWeight, string> = {
  400: 'noto-sans-jp-japanese-400-normal.woff2',
  500: 'noto-sans-jp-japanese-500-normal.woff2',
};

export const STYLESHEET_NAME = 'noto-sans-jp.css';
export const MIN_SITE_SUBSET_BYTES = 8000;
export const MAX_SITE_SUBSET_BYTES = 600000;
export const MIN_PAGE_SUBSET_BYTES = 1000;
export const MAX_PAGE_SUBSET_BYTES = 140000;

const TEXT_EXTENSIONS = new Set(['.md', '.mdx', '.astro', '.ts', '.css', '.json', '.txt', '.svg', '.html']);

export const BASE_RANGES: readonly (readonly [number, number])[] = [
  [0x0020, 0x007e],
  [0x00a0, 0x00a0],
  [0x00b7, 0x00b7],
  [0x00d7, 0x00d7],
  [0x2010, 0x2015],
  [0x2018, 0x201d],
  [0x2025, 0x2026],
  [0x2032, 0x2033],
  [0x3000, 0x303f],
  [0x3040, 0x309f],
  [0x30a0, 0x30ff],
  [0x31f0, 0x31ff],
  [0xff00, 0xffef],
];

const NAMED_ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: '\u00a0',
  hellip: '\u2026',
  mdash: '\u2014',
  ndash: '\u2013',
  times: '\u00d7',
  middot: '\u00b7',
};

type FaceFile = { weight: FontWeight; href: string };

type VerticalMetrics = { unitsPerEm: number; ascent: number; descent: number; lineGap: number };

export type SourceFace = {
  readonly weight: FontWeight;
  readonly bytes: Buffer;
  readonly statKey: string;
  readonly codes: Set<number>;
};

export type InlinedNotoFace = {
  readonly weight: number;
  readonly display: string;
  readonly href: string;
  readonly unicodeRange: string;
};

export type JaFontViolationRule =
  | 'unresolved-ja-font-link'
  | 'unexpected-ja-font'
  | 'missing-font-face'
  | 'invalid-font-display'
  | 'missing-font-file'
  | 'subset-byte-budget'
  | 'missing-glyphs'
  | 'unused-glyphs'
  | 'invalid-unicode-range'
  | 'ascii-unicode-range'
  | 'incomplete-unicode-range'
  | 'unused-unicode-range'
  | 'orphan-font-file';

export type JaFontViolation = {
  readonly file: string;
  readonly rule: JaFontViolationRule;
  readonly message: string;
};

export function decodeEntities(text: string): string {
  return text.replace(/&(#[xX][0-9a-fA-F]+|#\d+|[a-zA-Z]+);/g, (entity, body: string) => {
    const code = body.startsWith('#x') || body.startsWith('#X')
      ? Number.parseInt(body.slice(2), 16)
      : body.startsWith('#')
        ? Number.parseInt(body.slice(1), 10)
        : null;
    if (code === null) return NAMED_ENTITIES[body] ?? entity;
    if (!Number.isInteger(code) || code < 0 || code > 0x10ffff) return entity;
    return String.fromCodePoint(code);
  });
}

export function collectCharacters(parts: readonly string[]): number[] {
  const codes = new Set<number>();
  for (const [start, end] of BASE_RANGES) {
    for (let code = start; code <= end; code += 1) codes.add(code);
  }
  for (const part of parts) {
    for (const char of decodeEntities(part)) {
      const code = char.codePointAt(0);
      if (code === undefined || code < 0x20) continue;
      codes.add(code);
    }
  }
  return [...codes].toSorted((left, right) => left - right);
}

export function collectPageCharacters(html: string): number[] {
  const visible = html
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<[^>]+>/g, ' ');
  const codes = new Set<number>();
  for (const char of decodeEntities(visible)) {
    const code = char.codePointAt(0);
    if (code === undefined || code < 0x80) continue;
    codes.add(code);
  }
  return [...codes].toSorted((left, right) => left - right);
}

export function charactersToText(codes: readonly number[]): string {
  let text = '';
  for (let index = 0; index < codes.length; index += 10000) {
    text += String.fromCodePoint(...codes.slice(index, index + 10000));
  }
  return text;
}

function hex(code: number): string {
  return code.toString(16).toUpperCase();
}

export function unicodeRange(codes: readonly number[]): string {
  const parts: string[] = [];
  let index = 0;
  while (index < codes.length) {
    const start = codes[index] ?? 0;
    let end = start;
    while (index + 1 < codes.length && codes[index + 1] === end + 1) {
      index += 1;
      end = codes[index] ?? end;
    }
    parts.push(start === end ? `U+${hex(start)}` : `U+${hex(start)}-${hex(end)}`);
    index += 1;
  }
  return parts.join(', ');
}

export function parseUnicodeRange(range: string): Set<number> {
  const codes = new Set<number>();
  const trimmed = range.trim();
  if (trimmed === '') throw new Error('unicode-range is empty');
  for (const part of trimmed.split(',')) {
    const token = part.trim();
    const match = /^U\+([0-9A-Fa-f]{1,6})(?:-([0-9A-Fa-f]{1,6}))?$/.exec(token);
    if (!match) throw new Error(`invalid unicode-range token "${token}"`);
    const start = Number.parseInt(match[1] ?? '', 16);
    const end = match[2] !== undefined ? Number.parseInt(match[2], 16) : start;
    if (end < start || end > 0x10ffff) throw new Error(`invalid unicode-range bounds "${token}"`);
    for (let code = start; code <= end; code += 1) codes.add(code);
  }
  return codes;
}

export function verticalOverrides(metrics: VerticalMetrics): { ascent: string; descent: string; lineGap: string } {
  const format = (value: number) => {
    const percent = Math.round((Math.abs(value) / metrics.unitsPerEm) * 1000) / 10;
    return `${percent}%`;
  };
  return { ascent: format(metrics.ascent), descent: format(metrics.descent), lineGap: format(metrics.lineGap) };
}

export function fontFaceCss(faces: readonly FaceFile[], range: string): string {
  return `${faces.map((face) => `@font-face {
  font-family: "Noto Sans JP";
  font-style: normal;
  font-weight: ${face.weight};
  font-display: optional;
  src: url("${face.href}") format("woff2");
  unicode-range: ${range};
}`).join('\n\n')}
`;
}

export function minifyFontFaceCss(css: string): string {
  return css
    .replace(/\s*\n\s*/g, '')
    .replace(/\s*([{}:;,])\s*/g, '$1')
    .replace(/;}/g, '}');
}

const JA_FONT_LINK_PATTERN = '<link\\b[^>]*\\bdata-ja-font(?:\\s*=\\s*"[^"]*")?[^>]*>';
const JA_FONT_LINK = new RegExp(JA_FONT_LINK_PATTERN, 'g');
const HAS_JA_FONT_LINK = new RegExp(JA_FONT_LINK_PATTERN);
const JA_FONT_STYLESHEET_LINK = /<link\b[^>]*\bhref\s*=\s*["']\/fonts\/noto-sans-jp\.css["'][^>]*>/i;

export function inlineJaFontHtml(html: string, css: string): string {
  return html.replace(JA_FONT_LINK, `<style>${minifyFontFaceCss(css)}</style>`);
}

export function extractInlinedNotoFaces(html: string): InlinedNotoFace[] {
  const faces: InlinedNotoFace[] = [];
  for (const styleMatch of html.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/gi)) {
    const css = styleMatch[1] ?? '';
    for (const faceMatch of css.matchAll(/@font-face\s*\{([^}]*)\}/gi)) {
      const body = faceMatch[1] ?? '';
      const family = /font-family\s*:\s*["']?([^;"']+)["']?/i.exec(body)?.[1]?.trim();
      if (family !== 'Noto Sans JP') continue;
      const weightRaw = /font-weight\s*:\s*(\d+)/i.exec(body)?.[1];
      const display = /font-display\s*:\s*([a-z-]+)/i.exec(body)?.[1]?.trim() ?? '';
      const href = /src\s*:\s*url\(\s*["']?([^"')]+)["']?\s*\)/i.exec(body)?.[1]?.trim() ?? '';
      const range = /unicode-range\s*:\s*([^;]+)/i.exec(body)?.[1]?.trim() ?? '';
      faces.push({
        weight: weightRaw !== undefined ? Number.parseInt(weightRaw, 10) : Number.NaN,
        display,
        href,
        unicodeRange: range,
      });
    }
  }
  return faces;
}

function asBuffer(bytes: Uint8Array): Buffer {
  return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
}

let sfntConversionQueue: Promise<unknown> = Promise.resolve();

export function woff2ToSfnt(bytes: Uint8Array): Promise<Buffer> {
  const task = sfntConversionQueue.then(async () => asBuffer(await convert(bytes, 'sfnt')));
  sfntConversionQueue = task.catch(() => undefined);
  return task;
}

function viewOf(bytes: Uint8Array): DataView {
  const copy = asBuffer(bytes);
  return new DataView(copy.buffer, copy.byteOffset, copy.byteLength);
}

function tagAt(view: DataView, offset: number): string {
  return String.fromCharCode(
    view.getUint8(offset),
    view.getUint8(offset + 1),
    view.getUint8(offset + 2),
    view.getUint8(offset + 3),
  );
}

function tableOffset(view: DataView, tag: string): number | undefined {
  const numTables = view.getUint16(4);
  for (let index = 0; index < numTables; index += 1) {
    const entry = 12 + index * 16;
    if (tagAt(view, entry) === tag) return view.getUint32(entry + 8);
  }
  return undefined;
}

export function readVerticalMetrics(sfnt: Uint8Array): VerticalMetrics {
  const view = viewOf(sfnt);
  const head = tableOffset(view, 'head');
  const hhea = tableOffset(view, 'hhea');
  if (head === undefined || hhea === undefined) throw new Error('font is missing head or hhea');
  return {
    unitsPerEm: view.getUint16(head + 18),
    ascent: view.getInt16(hhea + 4),
    descent: view.getInt16(hhea + 6),
    lineGap: view.getInt16(hhea + 8),
  };
}

function addFormat4(view: DataView, offset: number, codes: Set<number>): void {
  const segCount = view.getUint16(offset + 6) / 2;
  const endCount = offset + 14;
  const startCount = endCount + segCount * 2 + 2;
  const idDelta = startCount + segCount * 2;
  const idRangeOffset = idDelta + segCount * 2;
  for (let index = 0; index < segCount; index += 1) {
    const end = view.getUint16(endCount + index * 2);
    const start = view.getUint16(startCount + index * 2);
    if (start === 0xffff || end < start) continue;
    const delta = view.getInt16(idDelta + index * 2);
    const rangeOffset = view.getUint16(idRangeOffset + index * 2);
    for (let code = start; code <= end; code += 1) {
      let glyphId: number;
      if (rangeOffset === 0) {
        glyphId = (code + delta) & 0xffff;
      } else {
        const glyphOffset = idRangeOffset + index * 2 + rangeOffset + (code - start) * 2;
        glyphId = view.getUint16(glyphOffset);
        if (glyphId !== 0) glyphId = (glyphId + delta) & 0xffff;
      }
      if (glyphId !== 0) codes.add(code);
    }
  }
}

function addFormat12(view: DataView, offset: number, codes: Set<number>): void {
  const groups = view.getUint32(offset + 12);
  let position = offset + 16;
  for (let index = 0; index < groups; index += 1) {
    const start = view.getUint32(position);
    const end = view.getUint32(position + 4);
    const glyph = view.getUint32(position + 8);
    position += 12;
    if (end < start || end - start > 100000) continue;
    for (let code = start; code <= end; code += 1) {
      if (glyph + (code - start) !== 0) codes.add(code);
    }
  }
}

export function codesInFont(sfnt: Uint8Array): Set<number> {
  const view = viewOf(sfnt);
  const cmap = tableOffset(view, 'cmap');
  if (cmap === undefined) throw new Error('font is missing cmap');
  const subtables = view.getUint16(cmap + 2);
  const codes = new Set<number>();
  for (let index = 0; index < subtables; index += 1) {
    const entry = cmap + 4 + index * 8;
    const offset = cmap + view.getUint32(entry + 4);
    const format = view.getUint16(offset);
    if (format === 4) addFormat4(view, offset, codes);
    if (format === 12) addFormat12(view, offset, codes);
  }
  if (codes.size === 0) throw new Error('font cmap has no glyphs');
  return codes;
}

function sourcePath(weight: FontWeight): string {
  return path.join(appDir, 'node_modules', '@fontsource', 'noto-sans-jp', 'files', SOURCE_FILE[weight]);
}

async function walk(dir: string, htmlOnly: boolean): Promise<string[]> {
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return [];
  }
  const nested = await Promise.all(entries.map(async (entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === 'node_modules' || entry.name === 'fonts') return [];
      return walk(full, htmlOnly);
    }
    const extension = path.extname(entry.name);
    if (htmlOnly) return extension === '.html' ? [full] : [];
    return TEXT_EXTENSIONS.has(extension) ? [full] : [];
  }));
  return nested.flat();
}

async function scannedCharacters(): Promise<number[]> {
  const sources = await walk(path.join(appDir, 'src'), false);
  const pages = await walk(path.join(appDir, 'dist'), true);
  const texts = await Promise.all([...sources, ...pages].map((file) => readFile(file, 'utf8')));
  return collectCharacters(texts);
}

function assertFallback(css: string, metrics: VerticalMetrics): void {
  const overrides = verticalOverrides(metrics);
  const expected = [
    ['ascent-override', overrides.ascent],
    ['descent-override', overrides.descent],
    ['line-gap-override', overrides.lineGap],
  ] as const;
  for (const [name, value] of expected) {
    const hits = css.split(`${name}: ${value}`).length - 1;
    if (hits < 2) {
      throw new Error(`${name}: ${value} appears ${hits} times in fonts.css; both fallback faces must match the source font`);
    }
  }
}

export async function loadSourceFace(weight: FontWeight): Promise<SourceFace> {
  const inputPath = sourcePath(weight);
  const [bytes, info] = await Promise.all([readFile(inputPath), stat(inputPath)]);
  const codes = codesInFont(await woff2ToSfnt(bytes));
  return { weight, bytes, statKey: `${weight}\0${info.size}\0${info.mtimeMs}`, codes };
}

function formatCodeSample(codes: readonly number[]): string {
  return codes.slice(0, 12).map((code) => `U+${hex(code)}`).join(', ');
}

async function subsetWeight(
  face: SourceFace,
  text: string,
  requested: readonly number[],
  minBytes: number,
  maxBytes: number,
  logSummary: boolean,
): Promise<{ bytes: Buffer; codes: number[] }> {
  const key = createHash('sha256')
    .update(`${face.statKey}\0${text}`)
    .digest('hex');
  const cacheDir = path.join(appDir, '.cache', 'noto-subset');
  const cachePath = path.join(cacheDir, `${key}.woff2`);
  let bytes: Buffer | undefined;
  try {
    bytes = asBuffer(await readFile(cachePath));
  } catch {
    bytes = undefined;
  }
  if (!bytes) {
    bytes = asBuffer(await subsetFont(face.bytes, text, { targetFormat: 'woff2' }));
  }

  if (bytes.byteLength < minBytes || bytes.byteLength > maxBytes) {
    throw new Error(`weight ${face.weight} subset is ${bytes.byteLength} bytes (expected ${minBytes}..${maxBytes})`);
  }

  const subsetCodes = codesInFont(await woff2ToSfnt(bytes));
  const missing = requested.filter((code) => face.codes.has(code) && !subsetCodes.has(code));
  if (missing.length > 0) {
    throw new Error(`weight ${face.weight} dropped ${missing.length} glyphs that the source font has (${formatCodeSample(missing)})`);
  }

  await mkdir(cacheDir, { recursive: true });
  await writeFile(cachePath, bytes);

  if (logSummary) {
    process.stdout.write(`${JSON.stringify({
      weight: face.weight,
      bytes: bytes.byteLength,
      glyphs: subsetCodes.size,
      requested: requested.length,
    })}\n`);
  }
  return { bytes, codes: [...subsetCodes].toSorted((left, right) => left - right) };
}

function outputDir(argv: readonly string[]): string {
  const flag = argv.indexOf('--out');
  if (flag === -1) return path.join(appDir, 'dist', 'fonts');
  const value = argv[flag + 1];
  if (!value) throw new Error('--out needs a directory');
  return path.resolve(value);
}

async function writeFacesCss(
  sourceFaces: readonly SourceFace[],
  requested: readonly number[],
  outDir: string,
  minBytes: number,
  maxBytes: number,
  writtenFiles: Set<string>,
  logSummary: boolean,
): Promise<string> {
  const text = charactersToText(requested);
  const faces: FaceFile[] = [];
  const ranges: number[][] = [];

  for (const source of sourceFaces) {
    const { bytes, codes } = await subsetWeight(source, text, requested, minBytes, maxBytes, logSummary);
    ranges.push(codes);
    const hash = createHash('sha256').update(bytes).digest('hex').slice(0, 8);
    const filename = `noto-sans-jp-${source.weight}-${hash}.woff2`;
    if (!writtenFiles.has(filename)) {
      writtenFiles.add(filename);
      await writeFile(path.join(outDir, filename), bytes);
    }
    faces.push({ weight: source.weight, href: `/fonts/${filename}` });
  }

  const first = ranges[0] ?? [];
  const shared = first.filter((code) => code >= 0x80 && ranges.every((range) => range.includes(code)));
  return fontFaceCss(faces, unicodeRange(shared));
}

export async function auditBuiltJaFonts(
  distDir: string,
  providedSources?: readonly SourceFace[],
): Promise<JaFontViolation[]> {
  const sourceFaces = providedSources ?? await Promise.all(WEIGHTS.map((weight) => loadSourceFace(weight)));
  const sourceByWeight = new Map<number, SourceFace>(sourceFaces.map((face) => [face.weight, face]));
  const fontsDir = path.resolve(distDir, 'fonts');
  const htmlPages = (await walk(distDir, true)).toSorted();
  const referencedFonts = new Set<string>();
  const fontCache = new Map<string, { readonly bytes: number; readonly codes: Set<number> } | null>();
  const violations: JaFontViolation[] = [];

  async function inspectFont(href: string): Promise<{ readonly filename: string; readonly info: { readonly bytes: number; readonly codes: Set<number> } | null }> {
    if (!href.startsWith('/fonts/')) return { filename: '', info: null };
    const filename = href.slice('/fonts/'.length);
    const fullPath = path.resolve(fontsDir, filename);
    if (path.dirname(fullPath) !== fontsDir) return { filename: '', info: null };
    referencedFonts.add(filename);
    if (fontCache.has(filename)) return { filename, info: fontCache.get(filename) ?? null };
    try {
      const bytes = asBuffer(await readFile(fullPath));
      const codes = codesInFont(await woff2ToSfnt(bytes));
      const info = { bytes: bytes.byteLength, codes };
      fontCache.set(filename, info);
      return { filename, info };
    } catch {
      fontCache.set(filename, null);
      return { filename, info: null };
    }
  }

  for (const file of htmlPages) {
    const rel = path.relative(distDir, file).split(path.sep).join('/');
    const html = await readFile(file, 'utf8');

    if (HAS_JA_FONT_LINK.test(html) || JA_FONT_STYLESHEET_LINK.test(html)) {
      violations.push({
        file: rel,
        rule: 'unresolved-ja-font-link',
        message: 'built HTML still contains a data-ja-font or /fonts/noto-sans-jp.css <link>.',
      });
    }

    const faces = extractInlinedNotoFaces(html);
    if (!rel.startsWith('ja/')) {
      if (faces.length > 0) {
        violations.push({
          file: rel,
          rule: 'unexpected-ja-font',
          message: `non-Japanese page inlined ${faces.length} Noto Sans JP @font-face rule(s).`,
        });
      }
      continue;
    }

    const pageCodes = collectPageCharacters(html);
    const pageCodeSet = new Set(pageCodes);
    const sharedExpected = pageCodes.filter((code) => sourceFaces.every((source) => source.codes.has(code)));
    const facesByWeight = new Map<number, InlinedNotoFace[]>();
    for (const face of faces) {
      if (!sourceByWeight.has(face.weight)) {
        violations.push({
          file: rel,
          rule: 'unexpected-ja-font',
          message: `unexpected Noto Sans JP @font-face weight "${String(face.weight)}".`,
        });
        continue;
      }
      const list = facesByWeight.get(face.weight) ?? [];
      list.push(face);
      facesByWeight.set(face.weight, list);
    }

    for (const weight of WEIGHTS) {
      const matches = facesByWeight.get(weight) ?? [];
      if (matches.length !== 1) {
        violations.push({
          file: rel,
          rule: 'missing-font-face',
          message: `expected 1 inlined Noto Sans JP @font-face for weight ${weight}, found ${matches.length}.`,
        });
        continue;
      }

      const face = matches[0]!;
      const source = sourceByWeight.get(weight)!;

      if (face.display !== 'optional') {
        violations.push({
          file: rel,
          rule: 'invalid-font-display',
          message: `weight ${weight} has font-display "${face.display}" instead of "optional".`,
        });
      }

      const { info } = await inspectFont(face.href);
      if (info === null) {
        violations.push({
          file: rel,
          rule: 'missing-font-file',
          message: `weight ${weight} references missing or unreadable font "${face.href}".`,
        });
      } else {
        if (info.bytes < MIN_PAGE_SUBSET_BYTES || info.bytes > MAX_PAGE_SUBSET_BYTES) {
          violations.push({
            file: rel,
            rule: 'subset-byte-budget',
            message: `weight ${weight} subset "${face.href}" is ${info.bytes} bytes (budget ${MIN_PAGE_SUBSET_BYTES}..${MAX_PAGE_SUBSET_BYTES}).`,
          });
        }

        const missing = pageCodes.filter((code) => source.codes.has(code) && !info.codes.has(code));
        if (missing.length > 0) {
          violations.push({
            file: rel,
            rule: 'missing-glyphs',
            message: `weight ${weight} is missing ${missing.length} page glyph(s) (${formatCodeSample(missing)}).`,
          });
        }

        const unused = [...info.codes].filter((code) => code >= 0x80 && !pageCodeSet.has(code));
        if (unused.length > 0) {
          violations.push({
            file: rel,
            rule: 'unused-glyphs',
            message: `weight ${weight} includes ${unused.length} non-ASCII glyph(s) not used on this page (${formatCodeSample(unused)}).`,
          });
        }
      }

      try {
        const rangeCodes = parseUnicodeRange(face.unicodeRange);
        const ascii = [...rangeCodes].filter((code) => code < 0x80);
        if (ascii.length > 0) {
          violations.push({
            file: rel,
            rule: 'ascii-unicode-range',
            message: `weight ${weight} unicode-range includes ${ascii.length} ASCII code point(s) (${formatCodeSample(ascii)}).`,
          });
        }

        const uncovered = sharedExpected.filter((code) => !rangeCodes.has(code));
        if (uncovered.length > 0) {
          violations.push({
            file: rel,
            rule: 'incomplete-unicode-range',
            message: `weight ${weight} unicode-range omits ${uncovered.length} page glyph(s) (${formatCodeSample(uncovered)}).`,
          });
        }

        const extraRange = [...rangeCodes].filter((code) => code >= 0x80 && !pageCodeSet.has(code));
        if (extraRange.length > 0) {
          violations.push({
            file: rel,
            rule: 'unused-unicode-range',
            message: `weight ${weight} unicode-range includes ${extraRange.length} unused code point(s) (${formatCodeSample(extraRange)}).`,
          });
        }
      } catch (error) {
        violations.push({
          file: rel,
          rule: 'invalid-unicode-range',
          message: `weight ${weight} has invalid unicode-range: ${error instanceof Error ? error.message : String(error)}.`,
        });
      }
    }
  }

  let fontEntries: string[];
  try {
    fontEntries = (await readdir(fontsDir)).toSorted();
  } catch {
    fontEntries = [];
  }
  for (const filename of fontEntries) {
    if (!referencedFonts.has(filename)) {
      violations.push({
        file: `fonts/${filename}`,
        rule: 'orphan-font-file',
        message: `dist/fonts/${filename} is not referenced by any built HTML page.`,
      });
    }
  }

  return violations.toSorted((left, right) => left.file.localeCompare(right.file) || left.rule.localeCompare(right.rule));
}

export async function writeSubset(outDir: string): Promise<void> {
  const sourceFaces = await Promise.all(WEIGHTS.map((weight) => loadSourceFace(weight)));
  const metrics = readVerticalMetrics(await woff2ToSfnt(sourceFaces[0]!.bytes));
  assertFallback(await readFile(path.join(appDir, 'src', 'styles', 'fonts.css'), 'utf8'), metrics);

  await rm(outDir, { recursive: true, force: true });
  await mkdir(outDir, { recursive: true });

  const writtenFiles = new Set<string>();
  const distDir = path.join(appDir, 'dist');
  if (path.resolve(outDir) !== path.join(distDir, 'fonts')) {
    const requested = await scannedCharacters();
    const css = await writeFacesCss(
      sourceFaces,
      requested,
      outDir,
      MIN_SITE_SUBSET_BYTES,
      MAX_SITE_SUBSET_BYTES,
      writtenFiles,
      true,
    );
    await writeFile(path.join(outDir, STYLESHEET_NAME), css);
    return;
  }

  const htmlPages = await walk(distDir, true);
  let inlined = 0;

  for (const file of htmlPages) {
    const html = await readFile(file, 'utf8');
    if (!HAS_JA_FONT_LINK.test(html)) continue;

    const requested = collectPageCharacters(html);
    if (requested.length === 0) {
      throw new Error(`${file} contains data-ja-font but no non-ASCII characters were found`);
    }

    const css = await writeFacesCss(
      sourceFaces,
      requested,
      outDir,
      MIN_PAGE_SUBSET_BYTES,
      MAX_PAGE_SUBSET_BYTES,
      writtenFiles,
      false,
    );
    const next = inlineJaFontHtml(html, css);
    if (next === html) {
      throw new Error(`failed to inline Noto Sans JP @font-face into ${file}`);
    }
    inlined += 1;
    await writeFile(file, next);
  }

  if (inlined === 0) {
    throw new Error('no built HTML files contained the data-ja-font link to inline');
  }

  const violations = await auditBuiltJaFonts(distDir, sourceFaces);
  if (violations.length > 0) {
    const summary = violations.map((v) => `${v.file} [${v.rule}] ${v.message}`).join('\n');
    throw new Error(`built JA font audit failed (${violations.length} violation(s)):\n${summary}`);
  }

  process.stdout.write(`${JSON.stringify({ pages: inlined, files: writtenFiles.size })}\n`);
}

if (import.meta.main) {
  await writeSubset(outputDir(process.argv));
}
