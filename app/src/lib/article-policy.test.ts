import { globSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { auditArticle, auditArticles, type ArticleDoc } from './article-policy';
import { assertUniquePublicPaths } from './docs';

const DOCS_DIR = fileURLToPath(new URL('../content/docs', import.meta.url));
const README_PATH = fileURLToPath(new URL('../../../README.md', import.meta.url));

function loadRepoDocs(): ArticleDoc[] {
  const files = globSync('**/*.{md,mdx}', { cwd: DOCS_DIR }).toSorted();
  return files.map((file) => ({
    path: file.replaceAll('\\', '/'),
    source: readFileSync(path.join(DOCS_DIR, file), 'utf8'),
  }));
}

describe('repository article policy', () => {
  it('enforces no heading backticks, no Mermaid theme overrides, and Japanese link spacing across all docs', () => {
    const docs = loadRepoDocs();
    expect(docs.length).toBeGreaterThanOrEqual(38);
    expect(auditArticles(docs)).toEqual([]);
  });

  it('enforces no Mermaid theme overrides in README.md', () => {
    const readme: ArticleDoc = { path: 'README.md', source: readFileSync(README_PATH, 'utf8') };
    const mermaidViolations = auditArticle(readme).filter((v) => v.rule === 'mermaid-theme');
    expect(mermaidViolations).toEqual([]);
  });

  it('keeps public URLs unique across tech/ and life/ docs', () => {
    const ids = loadRepoDocs().map((doc) => doc.path.replace(/\.(?:md|mdx)$/, ''));
    expect(() => assertUniquePublicPaths(ids)).not.toThrow();
  });
});

describe('auditArticle', () => {
  it('rejects backticks in headings outside fenced code blocks', () => {
    const source = [
      '---',
      'title: Test',
      'description: Test',
      '---',
      '## Using `mdx()` safely',
      '```markdown',
      '## `ignored inside code fence`',
      '```',
    ].join('\n');

    expect(auditArticle({ path: 'tech/post.mdx', source }).map((v) => ({ line: v.line, rule: v.rule }))).toEqual([
      { line: 5, rule: 'heading-backtick' },
    ]);
  });

  it('rejects Mermaid theme directives and YAML frontmatter themes inside mermaid fences', () => {
    const source = [
      '```mermaid',
      '%%{init: {"theme": "dark"}}%%',
      'flowchart LR',
      '  a --> b',
      '```',
      '',
      '```mermaid',
      '---',
      'config:',
      '  theme: forest',
      '---',
      'flowchart LR',
      '  a --> b',
      '```',
    ].join('\n');

    expect(auditArticle({ path: 'tech/post.mdx', source }).map((v) => ({ line: v.line, rule: v.rule }))).toEqual([
      { line: 2, rule: 'mermaid-theme' },
      { line: 10, rule: 'mermaid-theme' },
    ]);
  });

  it('enforces half-width spaces around Markdown links in Japanese prose except adjacent to full-width punctuation', () => {
    const bad = [
      '日本語[リンク](https://example.com)です。',
      '句読点、 [リンク](https://example.com) 。',
      '括弧（ [リンク](https://example.com) ）',
    ].join('\n');

    expect(auditArticle({ path: 'ja/tech/post.mdx', source: bad }).map((v) => v.rule)).toEqual([
      'ja-link-spacing',
      'ja-link-spacing',
      'ja-link-spacing',
      'ja-link-spacing',
      'ja-link-spacing',
      'ja-link-spacing',
    ]);

    const good = [
      '日本語 [リンク](https://example.com) です。',
      '句読点、[リンク](https://example.com)。',
      '括弧（[リンク](https://example.com)）',
      'インラインコード `日本語[リンク](https://example.com)です` は無視。',
    ].join('\n');

    expect(auditArticle({ path: 'ja/tech/post.mdx', source: good })).toEqual([]);
  });
});
