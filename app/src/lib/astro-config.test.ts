import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const ASTRO_CONFIG_PATH = fileURLToPath(new URL('../../astro.config.ts', import.meta.url));

describe('astro.config.ts invariants', () => {
  const source = readFileSync(ASTRO_CONFIG_PATH, 'utf8');

  it('calls mdx() without optimize: true so diagram CSS is not written into set:html', () => {
    expect(source).toMatch(/\bmdx\(\s*\)/);
    expect(source).not.toMatch(/\bmdx\s*\(\s*\{[^}]*\boptimize\s*:\s*true\b/s);
  });

  it('keeps koborin.ai as the sole public site host', () => {
    expect(source).toMatch(/\bsite\s*:\s*["']https:\/\/koborin\.ai["']/);
  });
});
