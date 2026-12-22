// What the review panel pastes into Claude's prompt: the comments, each with where it points and the
// code it is about. Pure, and in no language of its own — the only words in it are the user's.

import { sanitizePaste } from '../term/paste'

export interface ReviewComment {
  id: string
  path: string
  /** which file the numbers count in: `old` is for lines that are only there as removed ones */
  side: 'new' | 'old'
  from: number
  to: number
  code: string[]
  text: string
}

/** enough to recognise the place; Claude has the file and the line numbers for the rest */
const CODE_MAX = 8

/**
 * Text that may go into a bracketed paste: every control but the tab and the newline is out
 * (src/term/paste.ts, the filter of every other paste), so code holding an `ESC[201~` cannot end the
 * paste and type the rest. A CR is a line break here, never a key.
 */
const clean = (s: string): string => sanitizePaste(s.replace(/\r\n?/g, '\n'))

/** A fence longer than any run of backticks in the code, so the code cannot close it. */
function fenced(code: string): string {
  const longest = Math.max(0, ...(code.match(/`+/g) ?? []).map((run) => run.length))
  const fence = '`'.repeat(Math.max(3, longest + 1))
  return `${fence}\n${code}\n${fence}`
}

function one(c: ReviewComment): string {
  const lines = c.code.flatMap((l) => clean(l.replace(/[\r\n]+$/, '')).split('\n'))
  const code = lines.length > CODE_MAX ? [...lines.slice(0, CODE_MAX), '…'] : lines
  const where = `${clean(c.path).replace(/[\t\n]/g, ' ')}:${c.from}${c.to === c.from ? '' : `-${c.to}`}${c.side === 'old' ? ' (removed)' : ''}`
  return [where, ...(code.length ? [fenced(code.join('\n'))] : []), clean(c.text).trim()].filter(Boolean).join('\n')
}

/**
 * `path:12` or `path:12-15`, the code in a fence, the comment; a blank line between two comments.
 * By path, then line, however they were written; no line break at the end, so the cursor stands after
 * the last word.
 */
export function reviewMessage(comments: readonly ReviewComment[]): string {
  return [...comments]
    .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : a.from - b.from || a.to - b.to))
    .map(one)
    .join('\n\n')
}
