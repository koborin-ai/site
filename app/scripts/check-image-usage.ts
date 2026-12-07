import { readdir, readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export type ImageViolation = {
  readonly file: string;
  readonly line: number;
  readonly rule: 'astro-assets-import' | 'astro-image-tag' | 'raw-img-tag' | 'markdown-asset-image';
  readonly message: string;
};

const SITE_IMAGE_HINT = 'Use SiteImage from app/src/components/SiteImage.astro instead.';
const OVERSIZED_BYTES = 500 * 1024;
const IMAGE_EXTENSIONS = new Set(['.jpg', '.jpeg', '.png']);

const ASTRO_ASSETS_IMPORT = /\bfrom\s+['"]astro:assets['"]/g;
const ASTRO_IMAGE_TAG = /<(Image|Picture)\b/g;
const RAW_IMG_TAG = /<img\b[^>]*>/gi;
const MARKDOWN_ASSET_IMAGE = /!\[[^\]]*\]\(([^)]*assets[^)]*\.(?:png|jpe?g|webp|avif|gif))\)/gi;

function lineNumberAt(source: string, index: number): number {
  let line = 1;
  for (let i = 0; i < index; i += 1) {
    if (source.charCodeAt(i) === 10) line += 1;
  }
  return line;
}

export function stripFencedCodeBlocks(source: string): string {
  const lines = source.split('\n');
  let fenceChar: string | null = null;
  let fenceLength = 0;

  return lines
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

export function auditMdxImages(file: string, source: string): ImageViolation[] {
  const cleaned = stripFencedCodeBlocks(source);
  const violations: ImageViolation[] = [];

  for (const match of cleaned.matchAll(ASTRO_ASSETS_IMPORT)) {
    violations.push({
      file,
      line: lineNumberAt(cleaned, match.index),
      rule: 'astro-assets-import',
      message: `direct import from astro:assets is forbidden in MDX. ${SITE_IMAGE_HINT}`,
    });
  }

  for (const match of cleaned.matchAll(ASTRO_IMAGE_TAG)) {
    violations.push({
      file,
      line: lineNumberAt(cleaned, match.index),
      rule: 'astro-image-tag',
      message: `<${match[1]}> is forbidden in MDX. ${SITE_IMAGE_HINT}`,
    });
  }

  for (const match of cleaned.matchAll(RAW_IMG_TAG)) {
    const tag = match[0];
    if (/\bsrc\s*=\s*\{/.test(tag) || /\bsrc\s*=\s*["'][^"']*assets\//i.test(tag)) {
      violations.push({
        file,
        line: lineNumberAt(cleaned, match.index),
        rule: 'raw-img-tag',
        message: `raw <img> for a local asset bypasses SiteImage presets. ${SITE_IMAGE_HINT}`,
      });
    }
  }

  for (const match of cleaned.matchAll(MARKDOWN_ASSET_IMAGE)) {
    violations.push({
      file,
      line: lineNumberAt(cleaned, match.index),
      rule: 'markdown-asset-image',
      message: `Markdown image syntax for "${match[1]}" bypasses SiteImage presets. ${SITE_IMAGE_HINT}`,
    });
  }

  return violations.toSorted((a, b) => a.line - b.line || a.rule.localeCompare(b.rule));
}

export function auditSourceAstroAssets(file: string, source: string): ImageViolation[] {
  if (file === 'src/components/SiteImage.astro') return [];
  const violations: ImageViolation[] = [];
  for (const match of source.matchAll(ASTRO_ASSETS_IMPORT)) {
    violations.push({
      file,
      line: lineNumberAt(source, match.index),
      rule: 'astro-assets-import',
      message: `direct import from astro:assets is only allowed in src/components/SiteImage.astro. ${SITE_IMAGE_HINT}`,
    });
  }
  return violations;
}

async function walkFiles(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true });
  const nested = await Promise.all(
    entries.map(async (entry) => {
      const full = path.join(dir, entry.name);
      return entry.isDirectory() ? walkFiles(full) : [full];
    }),
  );
  return nested.flat();
}

async function main(): Promise<void> {
  const scriptDir = path.dirname(fileURLToPath(import.meta.url));
  const appDir = path.join(scriptDir, '..');
  const docsDir = path.join(appDir, 'src', 'content', 'docs');
  const srcDir = path.join(appDir, 'src');
  const assetsDir = path.join(appDir, 'src', 'assets');

  const mdxFiles = (await walkFiles(docsDir)).filter((file) => file.endsWith('.mdx')).toSorted();
  const sourceFiles = (await walkFiles(srcDir))
    .filter((file) => (file.endsWith('.astro') || file.endsWith('.ts')) && !file.endsWith('.test.ts'))
    .toSorted();

  const violations: ImageViolation[] = [];

  for (const file of mdxFiles) {
    const rel = path.relative(appDir, file).split(path.sep).join('/');
    violations.push(...auditMdxImages(rel, await readFile(file, 'utf8')));
  }

  for (const file of sourceFiles) {
    const rel = path.relative(appDir, file).split(path.sep).join('/');
    violations.push(...auditSourceAstroAssets(rel, await readFile(file, 'utf8')));
  }

  const assetFiles = (await walkFiles(assetsDir)).toSorted();
  const largeAssets: { readonly rel: string; readonly sizeKb: number }[] = [];
  for (const file of assetFiles) {
    if (!IMAGE_EXTENSIONS.has(path.extname(file).toLowerCase())) continue;
    const info = await stat(file);
    if (info.size > OVERSIZED_BYTES) {
      largeAssets.push({
        rel: path.relative(appDir, file).split(path.sep).join('/'),
        sizeKb: Math.round(info.size / 1024),
      });
    }
  }

  for (const violation of violations) {
    process.stderr.write(`${violation.file}:${violation.line} ${violation.rule} ${violation.message}\n`);
  }
  if (largeAssets.length > 0) {
    process.stdout.write(`oversized source images (>500KB): ${largeAssets.length}\n`);
    for (const asset of largeAssets) {
      process.stdout.write(`  ${asset.rel} (${asset.sizeKb}KB)\n`);
    }
  }
  process.stdout.write(`mdx files ${mdxFiles.length}\nsource files ${sourceFiles.length}\nviolations ${violations.length}\n`);

  if (violations.length > 0) process.exit(1);
}

if (import.meta.main) {
  await main();
}
