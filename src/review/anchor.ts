// Where a comment points, and where that is now. The file goes on changing while it is reviewed —
// that is what the agent next door is doing — so a place is remembered by the lines themselves, not
// by their position in a diff that is read again every few seconds. Pure.

import type { ReviewComment } from './message'
import type { ReviewHunk, ReviewLine } from './parse'

/** the lines a comment is about, in the numbers they had when it was made */
export type Where = Omit<ReviewComment, 'id' | 'path' | 'text'>

/** a run of lines inside one hunk: indexes into its `lines`, both ends included */
export interface Run {
  hunk: number
  lo: number
  hi: number
}

/** the lines a side is made of: the new file is what was kept and added, the old one here only what was removed */
const onSide = (l: ReviewLine, side: Where['side']): boolean => (side === 'old' ? l.kind === 'del' : l.kind !== 'del')
const numberOf = (l: ReviewLine, side: Where['side']): number => (side === 'old' ? l.oldNo : l.newNo) ?? 0

/** What a run is called: numbers of the new file, unless there is nothing but removed lines in it. Null for an empty one. */
export function describe(lines: readonly ReviewLine[], lo: number, hi: number): Where | null {
  const run = lines.slice(Math.max(0, lo), hi + 1)
  if (run.length === 0) return null
  const side = run.some((l) => l.kind !== 'del') ? 'new' : 'old'
  const use = run.filter((l) => onSide(l, side))
  return { side, from: numberOf(use[0], side), to: numberOf(use[use.length - 1], side), code: use.map((l) => l.text) }
}

/**
 * The same lines in a diff read later: the run with the same text, the one closest to where it was
 * if there are several. Null when they are gone.
 */
export function locate(hunks: readonly ReviewHunk[], at: Where): Run | null {
  let best: Run | null = null
  let off = Infinity
  hunks.forEach((h, hunk) => {
    const own = h.lines.flatMap((l, i) => (onSide(l, at.side) ? [i] : []))
    for (let s = 0; s + at.code.length <= own.length; s++) {
      if (!at.code.every((text, k) => h.lines[own[s + k]].text === text)) continue
      const d = Math.abs(numberOf(h.lines[own[s]], at.side) - at.from)
      if (d < off) {
        off = d
        best = { hunk, lo: own[s], hi: own[s + at.code.length - 1] }
      }
    }
  })
  return best
}
