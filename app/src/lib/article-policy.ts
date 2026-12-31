export type ArticlePolicyRule =
  | 'heading-backtick'
  | 'mermaid-theme'
  | 'ja-link-spacing';

export type ArticlePolicyViolation = {
  readonly path: string;
  readonly line: number;
  readonly rule: ArticlePolicyRule;
  readonly message: string;
};

export type ArticleDoc = {
  readonly path: string;
  readonly source: string;
};

const HEADING_RE = /^#{1,6}\s+/;
const FENCE_RE = /^\s*(`{3,}|~{3,})(.*)$/;
const MERMAID_INIT_THEME_RE = /%%\{[\s\S]*?\btheme\b[\s\S]*?\}%%/i;
const MERMAID_YAML_THEME_RE = /^\s*theme\s*:/i;

const JP_CHAR = '[\u3040-\u309F\u30A0-\u30FF\u4E00-\u9FFF\u3400-\u4DBFー]';
const MD_LINK = '\\[[^\\]]+\\]\\([^)]+\\)';
const JP_BEFORE_LINK_RE = new RegExp(`${JP_CHAR}${MD_LINK}`, 'g');
const JP_AFTER_LINK_RE = new RegExp(`${MD_LINK}${JP_CHAR}`, 'g');
const SPACE_AFTER_PUNCT_RE = new RegExp(`[、。（）]\\s+${MD_LINK}`, 'g');
const SPACE_BEFORE_PUNCT_RE = new RegExp(`${MD_LINK}\\s+[、。（）]`, 'g');

function stripInlineCode(line: string): string {
  return line.replace(/`[^`]*`/g, 'CODE');
}

export function auditArticle(doc: ArticleDoc): ArticlePolicyViolation[] {
  const violations: ArticlePolicyViolation[] = [];
  const lines = doc.source.split(/\r?\n/);
  const isJa = doc.path.startsWith('ja/') || doc.path.includes('/ja/');

  let inFrontmatter = false;
  let fenceChar: string | null = null;
  let fenceLength = 0;
  let fenceLang = '';

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    const lineNumber = index + 1;

    if (index === 0 && line === '---') {
      inFrontmatter = true;
      continue;
    }
    if (inFrontmatter) {
      if (line === '---') inFrontmatter = false;
      continue;
    }

    const fence = FENCE_RE.exec(line);
    if (fenceChar === null) {
      if (fence !== null) {
        fenceChar = fence[1][0];
        fenceLength = fence[1].length;
        fenceLang = fence[2].trim().toLowerCase().split(/\s+/)[0] ?? '';
        continue;
      }
    } else {
      if (fence !== null && fence[1][0] === fenceChar && fence[1].length >= fenceLength && fence[2].trim() === '') {
        fenceChar = null;
        fenceLength = 0;
        fenceLang = '';
        continue;
      }
      if (fenceLang === 'mermaid' && (MERMAID_INIT_THEME_RE.test(line) || MERMAID_YAML_THEME_RE.test(line))) {
        violations.push({
          path: doc.path,
          line: lineNumber,
          rule: 'mermaid-theme',
          message: 'Do not set a Mermaid theme inside a diagram fence; rehype-diagrams.ts paints diagrams with --diagram-* tokens.',
        });
      }
      continue;
    }

    if (HEADING_RE.test(line) && line.includes('`')) {
      violations.push({
        path: doc.path,
        line: lineNumber,
        rule: 'heading-backtick',
        message: `Do not put backticks in a heading: ${line.trim()}`,
      });
    }

    if (isJa) {
      const stripped = stripInlineCode(line);
      for (const match of stripped.matchAll(JP_BEFORE_LINK_RE)) {
        violations.push({
          path: doc.path,
          line: lineNumber,
          rule: 'ja-link-spacing',
          message: `Insert a half-width space before the Markdown link: ${match[0]}`,
        });
      }
      for (const match of stripped.matchAll(JP_AFTER_LINK_RE)) {
        violations.push({
          path: doc.path,
          line: lineNumber,
          rule: 'ja-link-spacing',
          message: `Insert a half-width space after the Markdown link: ${match[0]}`,
        });
      }
      for (const match of stripped.matchAll(SPACE_AFTER_PUNCT_RE)) {
        violations.push({
          path: doc.path,
          line: lineNumber,
          rule: 'ja-link-spacing',
          message: `Remove space between full-width punctuation and Markdown link: ${match[0]}`,
        });
      }
      for (const match of stripped.matchAll(SPACE_BEFORE_PUNCT_RE)) {
        violations.push({
          path: doc.path,
          line: lineNumber,
          rule: 'ja-link-spacing',
          message: `Remove space between Markdown link and full-width punctuation: ${match[0]}`,
        });
      }
    }
  }

  return violations;
}

export function auditArticles(docs: readonly ArticleDoc[]): ArticlePolicyViolation[] {
  return docs.flatMap((doc) => auditArticle(doc));
}
