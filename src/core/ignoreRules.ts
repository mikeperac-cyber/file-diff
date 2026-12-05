export const DEFAULT_IGNORE_PATTERNS: readonly string[] = [
  // Source control / editor internals
  '.git/',
  '.svn/',
  '.hg/',
  '.vs/',
  '.vscode/',
  '.idea/',
  '.fleet/',

  // Build output
  'bin/',
  'obj/',
  'node_modules/',
  'dist/',
  'build/',
  'out/',
  'target/',
  '__pycache__/',
  '.pytest_cache/',
  '.venv/',
  'venv/',
  '.next/',
  '.nuxt/',
  '.gradle/',
  '.mypy_cache/',
  '.ruff_cache/',
  'packages/',
  'TestResults/',

  // OS noise
  '$RECYCLE.BIN/',
  'System Volume Information/',
  'Thumbs.db',
  'desktop.ini',
  '.DS_Store',

  // Transient files
  '*.tmp',
  '*.temp',
  '*.log',
  '*.swp',
  '*.swo',
  '*~',
  '*.bak',
  '*.orig',
  '*.rej',
  '~$*',
];

export function combineIgnorePatterns(userPatterns?: string[]): string[] {
  const combined = [...DEFAULT_IGNORE_PATTERNS];
  const seen = new Set(combined.map((p) => p.toLowerCase()));

  for (const pattern of userPatterns ?? []) {
    const cleaned = (pattern ?? '').trim();
    if (cleaned.length > 0 && !cleaned.startsWith('#') && !seen.has(cleaned.toLowerCase())) {
      combined.push(cleaned);
      seen.add(cleaned.toLowerCase());
    }
  }

  return combined;
}

function globToRegex(pattern: string): RegExp {
  let escaped = '';
  let i = 0;
  while (i < pattern.length) {
    const ch = pattern[i];
    if (ch === '*') {
      if (pattern[i + 1] === '*') {
        escaped += '.*';
        i += 2;
        if (pattern[i] === '/') i++;
        continue;
      }
      escaped += '[^/]*';
    } else if (ch === '?') {
      escaped += '[^/]';
    } else if ('\\^$.|+()[]{}'.includes(ch)) {
      escaped += '\\' + ch;
    } else {
      escaped += ch;
    }
    i++;
  }
  return new RegExp(`^${escaped}$`, 'i');
}

export class GlobMatcher {
  private readonly dirRules: RegExp[] = [];
  private readonly fileRules: Array<{ regex: RegExp; pathScoped: boolean }> = [];

  constructor(patterns: string[]) {
    for (const raw of patterns) {
      const trimmed = raw.trim().replace(/\\/g, '/');
      if (!trimmed || trimmed.startsWith('#')) continue;

      if (trimmed.endsWith('/')) {
        const dirPattern = trimmed.slice(0, -1).replace(/^\/+/, '');
        this.dirRules.push(globToRegex(dirPattern));
      } else {
        const cleaned = trimmed.replace(/^\/+/, '');
        this.fileRules.push({
          regex: globToRegex(cleaned),
          pathScoped: cleaned.includes('/'),
        });
      }
    }
  }

  isIgnored(relativePath: string, isDirectory: boolean): boolean {
    const norm = relativePath.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
    if (!norm) return false;

    const segments = norm.split('/');

    for (const dirRule of this.dirRules) {
      if (dirRule.test(norm)) return true;
      for (let i = 0; i < (isDirectory ? segments.length : segments.length - 1); i++) {
        if (dirRule.test(segments[i])) return true;
      }
    }

    const leaf = segments[segments.length - 1];
    for (const rule of this.fileRules) {
      if (rule.pathScoped) {
        if (rule.regex.test(norm)) return true;
      } else {
        if (rule.regex.test(leaf) || rule.regex.test(norm)) return true;
      }
    }

    return false;
  }
}
