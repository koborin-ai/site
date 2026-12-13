import { readFileSync } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { chromium } from 'playwright';
import { describe, expect, it } from 'vitest';
import HomePage from '../components/HomePage.astro';
import QuietList from '../components/QuietList.astro';

const require = createRequire(import.meta.url);
const origin = 'https://koborin.ai';
const DESKTOP_WIDTHS = [1024, 1280] as const;

function stylesheets(): string[] {
  const shellUrl = new URL('../components/SiteShell.astro', import.meta.url);
  const shell = readFileSync(shellUrl, 'utf8');
  return [...shell.matchAll(/import '(\.\.\/styles\/[^']+\.css)'/g)].map((match) =>
    pathToFileURL(fileURLToPath(new URL(match[1], shellUrl))).href,
  );
}

function readSource(relativePath: string): string {
  return readFileSync(new URL(relativePath, import.meta.url), 'utf8');
}

function jevSpecItem(): { title: string; date: string; href: string } {
  const mdx = readSource('../content/docs/tech/jev-spec-introduction.mdx');
  const title = mdx.match(/^title:\s*"([^"]+)"/m)?.[1];
  const date = mdx.match(/^publishedAt:\s*(\d{4}-\d{2}-\d{2})/m)?.[1]?.replaceAll('-', '/');
  if (!title || !date) throw new Error('jev-spec-introduction.mdx frontmatter missing title or publishedAt');
  return { title, date, href: '/blog/jev-spec-introduction/' };
}

async function renderHomeDocument(includeWebFonts: boolean): Promise<{ dir: string; file: string }> {
  const container = await AstroContainer.create({ astroConfig: { site: origin } });
  const home = await container.renderToString(HomePage, {
    props: { locale: 'en' },
    request: new Request(`${origin}/`),
  });
  const writing = await container.renderToString(QuietList, {
    props: { items: [jevSpecItem()] },
  });
  const body = `${home}\n<section class="block">${writing}</section>`;
  const geistUrl = pathToFileURL(
    require.resolve('@fontsource-variable/geist/files/geist-latin-wght-normal.woff2'),
  ).href;
  const geistMonoUrl = pathToFileURL(
    require.resolve('@fontsource-variable/geist-mono/files/geist-mono-latin-wght-normal.woff2'),
  ).href;

  const links = stylesheets()
    .filter((href) => includeWebFonts || !href.endsWith('/fonts.css'))
    .map((href) => `<link rel="stylesheet" href="${href}">`)
    .join('\n');

  const fallbackOnlyCss = readSource('./fonts.css').replace(
    /@font-face\s*\{\s*font-family:\s*"Geist(?: Mono)?";[\s\S]*?\}/g,
    '',
  );

  const webFontOverride = includeWebFonts
    ? `@font-face {
  font-family: "Geist";
  font-style: normal;
  font-display: block;
  font-weight: 100 900;
  src: url("${geistUrl}") format("woff2");
}
@font-face {
  font-family: "Geist Mono";
  font-style: normal;
  font-display: block;
  font-weight: 100 900;
  src: url("${geistMonoUrl}") format("woff2");
}`
    : fallbackOnlyCss;

  const dir = await mkdtemp(path.join(tmpdir(), 'fonts-check-'));
  const file = path.join(dir, 'home.html');
  const html = `<!doctype html>
<html lang="en" data-theme="dark">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
${links}
<style>
${webFontOverride}
</style>
</head>
<body>
<main class="column">
${body}
</main>
</body>
</html>`;
  await writeFile(file, html);
  return { dir, file };
}

type HomeMetrics = {
  bioLines: number;
  bioHeight: number;
  badgeOnFirstLine: boolean;
  jevLines: number;
  jevHeight: number;
  heroTextWidth: number;
  jevTextWidth: number;
};

describe('font loading and fallback metrics', () => {
  it('preloads Geist and Geist Mono with crossorigin in Head.astro', () => {
    const head = readSource('../components/Head.astro');
    expect(head).toContain("@fontsource-variable/geist/files/geist-latin-wght-normal.woff2?url");
    expect(head).toContain("@fontsource-variable/geist-mono/files/geist-mono-latin-wght-normal.woff2?url");
    expect(head).toContain('rel="preload" href={geistFontUrl} as="font" type="font/woff2" crossorigin');
    expect(head).toContain('rel="preload" href={geistMonoFontUrl} as="font" type="font/woff2" crossorigin');
  });

  it('defines metric-matched Latin fallbacks and scopes Noto Sans JP Fallback to CJK', () => {
    const fontsCss = readSource('./fonts.css');
    const siteCss = readSource('./site.css');

    expect(fontsCss).toContain('font-family: "Geist Fallback"');
    expect(fontsCss).toContain('font-family: "Geist Mono Fallback"');
    expect(fontsCss).toMatch(/font-family: "Geist";[\s\S]*?font-display: swap;/);
    expect(fontsCss).toMatch(/font-family: "Geist Mono";[\s\S]*?font-display: swap;/);

    const notoFallbackBlocks = [
      ...fontsCss.matchAll(/@font-face\s*\{\s*font-family:\s*"Noto Sans JP Fallback";[\s\S]*?\}/g),
    ].map((match) => match[0]);
    expect(notoFallbackBlocks).toHaveLength(2);
    for (const block of notoFallbackBlocks) {
      expect(block).toContain('unicode-range:');
      expect(block).not.toContain('U+0000-00FF');
    }

    expect(siteCss).toContain('"Geist", "Geist Fallback"');
    expect(siteCss).toContain('"Geist Mono", "Geist Mono Fallback"');
  });

  it('keeps the hero line and jev-spec title on one line at 1024px and 1280px before and after Geist loads', async () => {
    const fallbackDoc = await renderHomeDocument(false);
    const webfontDoc = await renderHomeDocument(true);
    const browser = await chromium.launch();

    try {
      async function measureAt(file: string, width: number, waitForGeist: boolean): Promise<HomeMetrics> {
        const page = await browser.newPage({ viewport: { width, height: 800 } });
        try {
          await page.goto(pathToFileURL(file).href);
          if (waitForGeist) {
            await page.evaluate(async () => {
              await document.fonts.load('400 15.5px "Geist"');
              await document.fonts.load('500 13px "Geist Mono"');
              await document.fonts.ready;
            });
          } else {
            await page.evaluate(async () => {
              await document.fonts.ready;
            });
          }
          return await page.evaluate(() => {
            const bio = document.querySelector<HTMLElement>('.bio');
            const badge = document.querySelector<HTMLElement>('.bio .badge');
            const jev = [...document.querySelectorAll<HTMLElement>('.quiet-list a.row')].find((el) =>
              el.textContent?.includes('jev-spec'),
            );
            if (!bio || !badge || !jev) throw new Error('expected home page elements missing');

            const bioRect = bio.getBoundingClientRect();
            const badgeRect = badge.getBoundingClientRect();
            const bioLineH = Number.parseFloat(getComputedStyle(bio).lineHeight);
            const jevRect = jev.getBoundingClientRect();
            const jevLineH = Number.parseFloat(getComputedStyle(jev).lineHeight);

            const range = document.createRange();
            range.selectNodeContents(bio);
            const heroTextWidth = range.getBoundingClientRect().width;
            range.selectNodeContents(jev);
            const jevTextWidth = range.getBoundingClientRect().width;

            return {
              bioLines: Math.round(bioRect.height / bioLineH),
              bioHeight: Math.round(bioRect.height * 10) / 10,
              badgeOnFirstLine: badgeRect.top - bioRect.top < bioLineH * 0.75,
              jevLines: Math.round(jevRect.height / jevLineH),
              jevHeight: Math.round(jevRect.height * 10) / 10,
              heroTextWidth: Math.round(heroTextWidth * 10) / 10,
              jevTextWidth: Math.round(jevTextWidth * 10) / 10,
            };
          });
        } finally {
          await page.close();
        }
      }

      for (const width of DESKTOP_WIDTHS) {
        const fallback = await measureAt(fallbackDoc.file, width, false);
        const webfont = await measureAt(webfontDoc.file, width, true);

        expect(webfont.bioLines, `webfont bio lines at ${width}px`).toBe(1);
        expect(webfont.badgeOnFirstLine, `webfont badge inline at ${width}px`).toBe(true);
        expect(webfont.jevLines, `webfont jev-spec lines at ${width}px`).toBe(1);

        expect(fallback.bioLines, `fallback bio lines at ${width}px`).toBe(1);
        expect(fallback.badgeOnFirstLine, `fallback badge inline at ${width}px`).toBe(true);
        expect(fallback.jevLines, `fallback jev-spec lines at ${width}px`).toBe(1);

        expect(fallback.heroTextWidth, `fallback hero width <= webfont at ${width}px`).toBeLessThanOrEqual(
          webfont.heroTextWidth,
        );
        expect(fallback.jevTextWidth, `fallback jev-spec width <= webfont at ${width}px`).toBeLessThanOrEqual(
          webfont.jevTextWidth,
        );
        expect(fallback.bioHeight, `bio height matches at ${width}px`).toBe(webfont.bioHeight);
        expect(fallback.jevHeight, `jev-spec height matches at ${width}px`).toBe(webfont.jevHeight);
      }
    } finally {
      await browser.close();
      await rm(fallbackDoc.dir, { recursive: true, force: true });
      await rm(webfontDoc.dir, { recursive: true, force: true });
    }
  }, 60_000);
});
