import { spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { diffRoutes, readBaseline } from './check-routes.ts';

const checkRoutesScript = fileURLToPath(new URL('./check-routes.ts', import.meta.url));

describe('diffRoutes', () => {
  it('allows generated og webp cards while requiring every baseline route to be built', () => {
    const result = diffRoutes(['/', '/blog/foo/'], ['/', '/blog/foo/', '/og/blog/foo.webp']);

    expect(result.missing).toEqual([]);
    expect(result.unexpected).toEqual([]);
    expect(result.duplicates).toEqual([]);
    expect(result.generated).toEqual(['/og/blog/foo.webp']);
  });

  it('flags stale baseline entries including removed Starlight pagefind routes', () => {
    const result = diffRoutes(
      ['/', '/pagefind/pagefind.js', '/pagefind/wasm.en.pagefind', '/blog/foo/'],
      ['/', '/blog/foo/'],
    );

    expect(result.missing).toEqual(['/pagefind/pagefind.js', '/pagefind/wasm.en.pagefind']);
    expect(result.unexpected).toEqual([]);
  });

  it('fails when a guarded top-level page disappears or an unguarded route appears', () => {
    const missingTalks = diffRoutes(['/', '/talks/', '/about/'], ['/', '/about/']);
    expect(missingTalks.missing).toEqual(['/talks/']);
    expect(missingTalks.unexpected).toEqual([]);

    const unguardedPages = diffRoutes(
      ['/'],
      ['/', '/blog/', '/ja/blog/', '/talks/', '/ja/talks/', '/about/', '/ja/about/', '/secret/'],
    );
    expect(unguardedPages.missing).toEqual([]);
    expect(unguardedPages.unexpected).toEqual([
      '/blog/',
      '/ja/blog/',
      '/talks/',
      '/ja/talks/',
      '/about/',
      '/ja/about/',
      '/secret/',
    ]);
  });

  it('flags duplicate entries in the baseline', () => {
    const result = diffRoutes(['/', '/talks/', '/talks/'], ['/', '/talks/']);

    expect(result.missing).toEqual([]);
    expect(result.unexpected).toEqual([]);
    expect(result.duplicates).toEqual(['/talks/']);
  });
});

describe('routes-baseline.txt', () => {
  it('guards every top-level live page and contains no stale pagefind entries or duplicates', async () => {
    const baseline = await readBaseline();
    const requiredTopLevel = [
      '/',
      '/about/',
      '/blog/',
      '/privacy-policy/',
      '/talks/',
      '/ja/',
      '/ja/about/',
      '/ja/blog/',
      '/ja/privacy-policy/',
      '/ja/talks/',
    ];

    for (const route of requiredTopLevel) {
      expect(baseline).toContain(route);
    }
    expect(baseline.filter((route) => route.startsWith('/pagefind/'))).toEqual([]);
    expect(new Set(baseline).size).toBe(baseline.length);
    expect(baseline).toEqual(baseline.toSorted());
  });
});

describe('check-routes cli', () => {
  it('exits 0 when dist matches the baseline and fails on stale entries or missing routes', async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'check-routes-cli-'));
    try {
      const distDir = path.join(root, 'dist');
      const baselinePath = path.join(root, 'routes-baseline.txt');
      await mkdir(path.join(distDir, 'talks'), { recursive: true });
      await mkdir(path.join(distDir, 'about'), { recursive: true });
      await mkdir(path.join(distDir, 'og', 'blog'), { recursive: true });
      await writeFile(path.join(distDir, 'index.html'), '');
      await writeFile(path.join(distDir, 'talks', 'index.html'), '');
      await writeFile(path.join(distDir, 'about', 'index.html'), '');
      await writeFile(path.join(distDir, 'og', 'blog', 'post.webp'), '');
      await writeFile(baselinePath, ['/', '/about/', '/talks/'].join('\n') + '\n');

      const passing = spawnSync(process.execPath, [checkRoutesScript, distDir, baselinePath], { encoding: 'utf8' });
      expect(passing.status).toBe(0);
      expect(passing.stdout).toContain('baseline 3\nactual 4\ngenerated og webp 1\nmissing 0\nadded 0\nduplicates 0\n');

      await writeFile(baselinePath, ['/', '/about/', '/pagefind/pagefind.js', '/talks/'].join('\n') + '\n');
      const stale = spawnSync(process.execPath, [checkRoutesScript, distDir, baselinePath], { encoding: 'utf8' });
      expect(stale.status).toBe(1);
      expect(stale.stderr).toContain('/pagefind/pagefind.js');

      await writeFile(baselinePath, ['/', '/about/', '/talks/'].join('\n') + '\n');
      await rm(path.join(distDir, 'talks'), { recursive: true, force: true });
      const missingTalks = spawnSync(process.execPath, [checkRoutesScript, distDir, baselinePath], {
        encoding: 'utf8',
      });
      expect(missingTalks.status).toBe(1);
      expect(missingTalks.stderr).toContain('/talks/');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('does not exit 0 without printing the report', () => {
    const result = spawnSync(process.execPath, [checkRoutesScript], { encoding: 'utf8' });
    expect(result.status === 0 && result.stdout === '').toBe(false);
  });
});
