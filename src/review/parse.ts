// A unified diff, taken apart for the review panel. Pure: no React, no node.
//
// A hunk is read by the line counts in its header, not by what its lines look like. A removed SQL
// comment is `--- text` and an added `++i` is `+++i`: only the counts tell them from a file header.

export interface ReviewLine {
  kind: 'add' | 'del' | 'ctx'
  /** its number in the old file; null for an added line */
  oldNo: number | null
  /** its number in the new file; null for a removed line */
  newNo: number | null
  /** without the leading `+`, `-` or space, and without the CR of a CRLF file */
  text: string
}

export interface ReviewHunk {
  /** `@@ -1,4 +1,6 @@`, that part alone */
  header: string
  /** what git puts after it, usually the function the hunk is in; '' when there is nothing */
  context: string
  lines: ReviewLine[]
}

const HUNK = /^(@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@)(.*)$/
const BINARY = /^(?:Binary files .* differ|GIT binary patch)$/

/**
 * Every hunk of the text, in order; a text that stops in the middle of one (electron/git.ts cuts long
 * diffs) gives the lines that are there. A file that turned into a link comes as two diffs in one
 * text, and its hunks are simply listed one after the other.
 */
export function parseUnified(text: string): { hunks: ReviewHunk[]; binary: boolean } {
  const hunks: ReviewHunk[] = []
  let binary = false
  let hunk: ReviewHunk | null = null
  let oldNo = 0
  let newNo = 0
  let oldLeft = 0
  let newLeft = 0

  const rows = text.split('\n')
  if (rows[rows.length - 1] === '') rows.pop() // the end of the last line, not an empty line after it
  for (const raw of rows) {
    const row = raw.replace(/\r+$/, '')
    if (hunk && (oldLeft > 0 || newLeft > 0)) {
      const mark = row[0]
      const rest = row.slice(1)
      if (mark === '+' && newLeft > 0) {
        hunk.lines.push({ kind: 'add', oldNo: null, newNo: newNo++, text: rest })
        newLeft--
        continue
      }
      if (mark === '-' && oldLeft > 0) {
        hunk.lines.push({ kind: 'del', oldNo: oldNo++, newNo: null, text: rest })
        oldLeft--
        continue
      }
      // an empty context line has lost its space with `diff.suppressBlankEmpty`
      if (mark === ' ' || mark === undefined) {
        hunk.lines.push({ kind: 'ctx', oldNo: oldNo++, newNo: newNo++, text: rest })
        oldLeft--
        newLeft--
        continue
      }
      if (mark === '\\') continue // "\ No newline at end of file", about the line before it
      hunk = null // fewer lines than the header promised: read this one as what it is
    }
    const m = HUNK.exec(row)
    if (m) {
      hunk = { header: m[1], context: m[6].trim(), lines: [] }
      hunks.push(hunk)
      oldNo = Number(m[2])
      newNo = Number(m[4])
      oldLeft = Number(m[3] ?? 1)
      newLeft = Number(m[5] ?? 1)
    } else if (BINARY.test(row)) binary = true
  }
  return { hunks, binary }
}
