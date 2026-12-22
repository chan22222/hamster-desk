// src/review/parse.ts: a diff taken apart into numbered lines. A wrong number here is a comment that
// sends Claude to the wrong line.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseUnified, type ReviewLine } from '../../src/review/parse'

const HEAD = 'diff --git a/a.ts b/a.ts\nindex 1a2b3c4..5d6e7f8 100644\n--- a/a.ts\n+++ b/a.ts\n'
/** `old new mark text`, one line each */
const flat = (lines: ReviewLine[]): string[] => lines.map((l) => `${l.oldNo ?? '.'} ${l.newNo ?? '.'} ${{ add: '+', del: '-', ctx: ' ' }[l.kind]}${l.text}`)

test('parseUnified numbers the lines of every hunk in both files', () => {
  const { hunks, binary } = parseUnified(`${HEAD}@@ -1,4 +1,5 @@ export function f()\n one\n-two\n+2\n+2b\n three\n four\n@@ -40,2 +41 @@\n x\n-y\n`)
  assert.equal(binary, false)
  assert.deepEqual(hunks.map((h) => [h.header, h.context]), [['@@ -1,4 +1,5 @@', 'export function f()'], ['@@ -40,2 +41 @@', '']])
  assert.deepEqual(flat(hunks[0].lines), ['1 1  one', '2 . -two', '. 2 +2', '. 3 +2b', '3 4  three', '4 5  four'])
  assert.deepEqual(flat(hunks[1].lines), ['40 41  x', '41 . -y'])
})

test('a count left out of the header is one, and a new or deleted file starts at its first line', () => {
  assert.deepEqual(flat(parseUnified('@@ -7 +7 @@\n-a\n+b\n').hunks[0].lines), ['7 . -a', '. 7 +b'])
  assert.deepEqual(flat(parseUnified('@@ -0,0 +1,2 @@\n+a\n+b\n').hunks[0].lines), ['. 1 +a', '. 2 +b'])
  assert.deepEqual(flat(parseUnified('@@ -1 +0,0 @@\n-a\n').hunks[0].lines), ['1 . -a'])
})

test('content that looks like a file header is content', () => {
  // a removed SQL comment and an added `++ x`; the next file's real header follows right after
  const { hunks } = parseUnified(`${HEAD}@@ -1,3 +1,3 @@\n--- drop table\n-@@ -1 +1 @@\n+++ b/x\n+diff --git a b\n z\n${HEAD}@@ -5 +5 @@\n-old\n+new\n`)
  assert.deepEqual(flat(hunks[0].lines), ['1 . --- drop table', '2 . -@@ -1 +1 @@', '. 1 +++ b/x', '. 2 +diff --git a b', '3 3  z'])
  assert.deepEqual(flat(hunks[1].lines), ['5 . -old', '. 5 +new'])
})

test('a CRLF file leaves no CR in the text or the context', () => {
  const { hunks } = parseUnified('@@ -1,2 +1,2 @@ class A {\r\n one\r\n-two\r\n+2\r\n')
  assert.equal(hunks[0].context, 'class A {')
  assert.deepEqual(flat(hunks[0].lines), ['1 1  one', '2 . -two', '. 2 +2'])
})

test('"No newline at end of file" is not a line, in the middle of a hunk or after it', () => {
  const { hunks } = parseUnified('@@ -1,2 +1,2 @@\n a\n-b\n\\ No newline at end of file\n+c\n\\ No newline at end of file\n@@ -9 +9 @@\n-x\n+y\n')
  assert.deepEqual(hunks.map((h) => flat(h.lines)), [['1 1  a', '2 . -b', '. 2 +c'], ['9 . -x', '. 9 +y']])
})

test('a text cut inside its last hunk gives the lines that are there', () => {
  const cut = '@@ -1,9 +1,9 @@\n a\n-b\n+c\n'
  const want = ['1 1  a', '2 . -b', '. 2 +c']
  assert.deepEqual(flat(parseUnified(cut).hunks[0].lines), want)
  assert.deepEqual(flat(parseUnified(cut.trimEnd()).hunks[0].lines), want)
  assert.deepEqual(parseUnified('@@ -1,9 +1,9 @@\n').hunks[0].lines, [])
  // short of what it promised with something after it: that something is still read as what it is
  assert.deepEqual(parseUnified(`${cut}diff --git a/b b/b\n@@ -5 +5 @@\n-x\n+y\n`).hunks.map((h) => flat(h.lines)), [want, ['5 . -x', '. 5 +y']])
})

test('an empty context line counts, with its space or without it', () => {
  assert.deepEqual(flat(parseUnified('@@ -1,3 +1,4 @@\n \n\n+x\n y\n').hunks[0].lines), ['1 1  ', '2 2  ', '. 3 +x', '3 4  y'])
})

test('a binary file is said to be one; a text that only mentions it is not', () => {
  assert.deepEqual(parseUnified('diff --git a/a.png b/a.png\nindex 1..2 100644\nBinary files a/a.png and b/a.png differ\n'), { hunks: [], binary: true })
  assert.equal(parseUnified('@@ -0,0 +1 @@\n+Binary files a and b differ\n').binary, false)
  assert.deepEqual(parseUnified(''), { hunks: [], binary: false })
  // a mode change or a pure rename: a header and nothing to read
  assert.deepEqual(parseUnified('diff --git a/a b/b\nsimilarity index 100%\nrename from a\nrename to b\n'), { hunks: [], binary: false })
})
