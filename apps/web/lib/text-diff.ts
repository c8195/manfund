export type DiffLineKind = 'context' | 'added' | 'removed';

export interface DiffLine {
  kind: DiffLineKind;
  oldLine: number | null;
  newLine: number | null;
  text: string;
}

export interface DiffSummary {
  added: number;
  removed: number;
  unchanged: number;
}

const MAX_DP_CELLS = 400_000;

function splitLines(text: string): string[] {
  if (!text) return [];
  return text.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');
}

export function computeLineDiff(before: string, after: string): DiffLine[] {
  const a = splitLines(before);
  const b = splitLines(after);

  if (a.length === 0 && b.length === 0) {
    return [];
  }

  let prefix = 0;
  while (prefix < a.length && prefix < b.length && a[prefix] === b[prefix]) {
    prefix += 1;
  }

  let suffix = 0;
  while (
    suffix < a.length - prefix &&
    suffix < b.length - prefix &&
    a[a.length - 1 - suffix] === b[b.length - 1 - suffix]
  ) {
    suffix += 1;
  }

  const out: DiffLine[] = [];
  for (let i = 0; i < prefix; i += 1) {
    out.push({
      kind: 'context',
      oldLine: i + 1,
      newLine: i + 1,
      text: a[i] ?? '',
    });
  }

  const aMidEnd = a.length - suffix;
  const bMidEnd = b.length - suffix;
  const m = aMidEnd - prefix;
  const n = bMidEnd - prefix;

  if (m > 0 && n > 0 && m * n <= MAX_DP_CELLS) {
    const dp = new Int32Array((m + 1) * (n + 1));
    const cols = n + 1;
    for (let i = m - 1; i >= 0; i -= 1) {
      const aLine = a[prefix + i];
      const rowOffset = i * cols;
      const nextRowOffset = (i + 1) * cols;
      for (let j = n - 1; j >= 0; j -= 1) {
        if (aLine === b[prefix + j]) {
          dp[rowOffset + j] = 1 + dp[nextRowOffset + j + 1];
        } else {
          const down = dp[nextRowOffset + j];
          const right = dp[rowOffset + j + 1];
          dp[rowOffset + j] = down >= right ? down : right;
        }
      }
    }

    let i = 0;
    let j = 0;
    while (i < m && j < n) {
      if (a[prefix + i] === b[prefix + j]) {
        out.push({
          kind: 'context',
          oldLine: prefix + i + 1,
          newLine: prefix + j + 1,
          text: a[prefix + i] ?? '',
        });
        i += 1;
        j += 1;
      } else if (dp[(i + 1) * cols + j] >= dp[i * cols + j + 1]) {
        out.push({
          kind: 'removed',
          oldLine: prefix + i + 1,
          newLine: null,
          text: a[prefix + i] ?? '',
        });
        i += 1;
      } else {
        out.push({
          kind: 'added',
          oldLine: null,
          newLine: prefix + j + 1,
          text: b[prefix + j] ?? '',
        });
        j += 1;
      }
    }

    while (i < m) {
      out.push({
        kind: 'removed',
        oldLine: prefix + i + 1,
        newLine: null,
        text: a[prefix + i] ?? '',
      });
      i += 1;
    }

    while (j < n) {
      out.push({
        kind: 'added',
        oldLine: null,
        newLine: prefix + j + 1,
        text: b[prefix + j] ?? '',
      });
      j += 1;
    }
  } else {
    for (let i = 0; i < m; i += 1) {
      out.push({
        kind: 'removed',
        oldLine: prefix + i + 1,
        newLine: null,
        text: a[prefix + i] ?? '',
      });
    }
    for (let j = 0; j < n; j += 1) {
      out.push({
        kind: 'added',
        oldLine: null,
        newLine: prefix + j + 1,
        text: b[prefix + j] ?? '',
      });
    }
  }

  for (let s = 0; s < suffix; s += 1) {
    const oldIdx = aMidEnd + s;
    const newIdx = bMidEnd + s;
    out.push({
      kind: 'context',
      oldLine: oldIdx + 1,
      newLine: newIdx + 1,
      text: a[oldIdx] ?? '',
    });
  }

  return out;
}

export function summarizeLineDiff(lines: readonly DiffLine[]): DiffSummary {
  let added = 0;
  let removed = 0;
  let unchanged = 0;
  for (const line of lines) {
    if (line.kind === 'added') added += 1;
    else if (line.kind === 'removed') removed += 1;
    else unchanged += 1;
  }
  return { added, removed, unchanged };
}
