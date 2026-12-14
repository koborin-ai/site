import path from 'node:path';
import type { Locale } from './docs';

export type DocEntry = {
  readonly path: string;
  readonly source: string;
};

export type LocaleParityRule =
  | 'missing-en'
  | 'missing-ja'
  | 'missing-frontmatter'
  | 'frontmatter-keys'
  | 'frontmatter-value'
  | 'assets-mismatch'
  | 'site-image-variants'
  | 'site-video-count';

export type LocaleParityViolation = {
  readonly pair: string;
  readonly rule: LocaleParityRule;
  readonly message: string;
};

const LOCALIZED_FRONTMATTER_KEYS = new Set(['title', 'description']);
const FRONTMATTER_BLOCK = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/;
const ASSET_IMPORT = /(?:^|\n)\s*import\s+(?:type\s+)?[\w*,\s{}]+?\s+from\s+['"]([^'"]+)['"]/g;
const SITE_IMAGE_TAG = /<SiteImage\b((?:[^"'<>]|"[^"]*"|'[^']*')*?)\/?>/g;
const VARIANT_ATTR = /\bvariant\s*=\s*(?:"([^"]+)"|'([^']+)'|\{\s*["']([^"']+)["']\s*\})/;
const SITE_VIDEO_TAG = /<SiteVideo\b/g;

function normalizeScalar(value: string): string {
  const trimmed = value.trim();
  if (
    trimmed.length >= 2 &&
    ((trimmed.startsWith('"') && trimmed.endsWith('"')) ||
      (trimmed.startsWith("'") && trimmed.endsWith("'")))
  ) {
    return trimmed.slice(1, -1).trim();
  }
  return trimmed;
}

export function parseFrontmatter(source: string): { frontmatter: Record<string, string>; body: string } | null {
  const match = FRONTMATTER_BLOCK.exec(source);
  if (!match) return null;

  const frontmatter: Record<string, string> = {};
  let currentKey: string | null = null;

  for (const line of match[1].split(/\r?\n/)) {
    if (line.trim() === '' || line.trimStart().startsWith('#')) continue;
    if (/^\s/.test(line) && currentKey !== null) {
      frontmatter[currentKey] = `${frontmatter[currentKey]}\n${line.trim()}`;
      continue;
    }
    const field = /^([a-zA-Z0-9_-]+):\s*(.*)$/.exec(line);
    if (!field) continue;
    currentKey = field[1];
    frontmatter[currentKey] = field[2];
  }

  return { frontmatter, body: source.slice(match[0].length) };
}

function stripFencedCodeBlocks(source: string): string {
  let fenceChar: string | null = null;
  let fenceLength = 0;

  return source
    .split(/\r?\n/)
    .map((line) => {
      const match = /^\s*(`{3,}|~{3,})(.*)$/.exec(line);
      if (fenceChar === null) {
        if (match !== null) {
          fenceChar = match[1][0];
          fenceLength = match[1].length;
          return '';
        }
        return line;
      }
      if (match !== null && match[1][0] === fenceChar && match[1].length >= fenceLength && match[2].trim() === '') {
        fenceChar = null;
        fenceLength = 0;
      }
      return '';
    })
    .join('\n');
}

function stripMarkupNoise(body: string): string {
  return stripFencedCodeBlocks(body)
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/\{\/\*[\s\S]*?\*\/\}/g, '');
}

function normalizeAssetPath(specifier: string, locale: Locale): string | null {
  const match = /(?:^|\/)assets\/(.+)$/.exec(specifier);
  if (!match) return null;
  const normalized = path.posix.normalize(match[1]);
  const suffix = locale === 'en' ? /-en(\.[a-z0-9]+)$/i : /-ja(\.[a-z0-9]+)$/i;
  return normalized.replace(suffix, '-<locale>$1');
}

export function extractAssetImports(body: string, locale: Locale): string[] {
  const cleaned = stripMarkupNoise(body);
  const assets: string[] = [];

  for (const match of cleaned.matchAll(ASSET_IMPORT)) {
    const asset = normalizeAssetPath(match[1], locale);
    if (asset !== null) assets.push(asset);
  }

  return assets.toSorted();
}

export function extractSiteImageVariants(body: string): string[] {
  const cleaned = stripMarkupNoise(body);
  const variants: string[] = [];

  for (const match of cleaned.matchAll(SITE_IMAGE_TAG)) {
    const variantMatch = VARIANT_ATTR.exec(match[1]);
    variants.push(variantMatch?.[1] ?? variantMatch?.[2] ?? variantMatch?.[3] ?? '<missing>');
  }

  return variants;
}

export function countSiteVideos(body: string): number {
  const cleaned = stripMarkupNoise(body);
  return [...cleaned.matchAll(SITE_VIDEO_TAG)].length;
}

function equalArrays(left: readonly string[], right: readonly string[]): boolean {
  return left.length === right.length && left.every((value, index) => value === right[index]);
}

export function auditLocalePairs(entries: readonly DocEntry[]): LocaleParityViolation[] {
  const enDocs = new Map<string, string>();
  const jaDocs = new Map<string, string>();

  for (const entry of entries) {
    const rel = entry.path.replaceAll('\\', '/');
    if (rel.startsWith('ja/')) {
      jaDocs.set(rel.slice(3), entry.source);
    } else {
      enDocs.set(rel, entry.source);
    }
  }

  const pairs = [...new Set([...enDocs.keys(), ...jaDocs.keys()])].toSorted();
  const violations: LocaleParityViolation[] = [];

  for (const pair of pairs) {
    const enSource = enDocs.get(pair);
    const jaSource = jaDocs.get(pair);

    if (enSource === undefined) {
      violations.push({
        pair,
        rule: 'missing-en',
        message: `ja/${pair} has no matching English counterpart ${pair}.`,
      });
      continue;
    }

    if (jaSource === undefined) {
      violations.push({
        pair,
        rule: 'missing-ja',
        message: `${pair} has no matching Japanese counterpart ja/${pair}.`,
      });
      continue;
    }

    const enParsed = parseFrontmatter(enSource);
    const jaParsed = parseFrontmatter(jaSource);

    if (enParsed === null || jaParsed === null) {
      const side = enParsed === null && jaParsed === null ? 'en and ja' : enParsed === null ? 'en' : 'ja';
      violations.push({
        pair,
        rule: 'missing-frontmatter',
        message: `${pair} is missing valid frontmatter on ${side} side.`,
      });
      continue;
    }

    const enKeys = Object.keys(enParsed.frontmatter).toSorted();
    const jaKeys = Object.keys(jaParsed.frontmatter).toSorted();
    if (!equalArrays(enKeys, jaKeys)) {
      violations.push({
        pair,
        rule: 'frontmatter-keys',
        message: `frontmatter keys differ: en=[${enKeys.join(', ')}] vs ja=[${jaKeys.join(', ')}].`,
      });
    }

    const sharedKeys = enKeys.filter((key) => key in jaParsed.frontmatter && !LOCALIZED_FRONTMATTER_KEYS.has(key));
    for (const key of sharedKeys) {
      const enVal = normalizeScalar(enParsed.frontmatter[key]);
      const jaVal = normalizeScalar(jaParsed.frontmatter[key]);
      if (enVal !== jaVal) {
        violations.push({
          pair,
          rule: 'frontmatter-value',
          message: `frontmatter "${key}" differs: en="${enVal}" vs ja="${jaVal}".`,
        });
      }
    }

    const enAssets = extractAssetImports(enParsed.body, 'en');
    const jaAssets = extractAssetImports(jaParsed.body, 'ja');
    if (!equalArrays(enAssets, jaAssets)) {
      violations.push({
        pair,
        rule: 'assets-mismatch',
        message: `imported assets differ: en=[${enAssets.join(', ')}] vs ja=[${jaAssets.join(', ')}].`,
      });
    }

    const enVariants = extractSiteImageVariants(enParsed.body);
    const jaVariants = extractSiteImageVariants(jaParsed.body);
    if (!equalArrays(enVariants, jaVariants)) {
      violations.push({
        pair,
        rule: 'site-image-variants',
        message: `SiteImage variants differ: en=[${enVariants.join(', ')}] vs ja=[${jaVariants.join(', ')}].`,
      });
    }

    const enVideos = countSiteVideos(enParsed.body);
    const jaVideos = countSiteVideos(jaParsed.body);
    if (enVideos !== jaVideos) {
      violations.push({
        pair,
        rule: 'site-video-count',
        message: `SiteVideo count differs: en=${enVideos} vs ja=${jaVideos}.`,
      });
    }
  }

  return violations.toSorted((left, right) => left.pair.localeCompare(right.pair) || left.rule.localeCompare(right.rule));
}
