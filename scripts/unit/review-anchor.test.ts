import assert from 'node:assert/strict'
import test from 'node:test'
import { describe, locate } from '../../src/review/anchor'
import { parseUnified } from '../../src/review/parse'

const diff = (body: string, at = '@@ -1,9 +1,9 @@'): ReturnType<typeof parseUnified>['hunks'] => {
  const lines = body.split('\n')
  const count = (skip: string): number => lines.filter((l) => l[0] !== skip).length
  const [, o, n] = /-(\d+).*\+(\d+)/.exec(at)!
  return parseUnified(`--- a/x\n+++ b/x\n@@ -${o},${count('+')} +${n},${count('-')} @@\n${body}\n`).hunks
}

test('describe names a run by the new file, and by the old one only when nothing of it was kept', () => {
  const [h] = diff(' a\n-b\n-c\n+B\n d')
  assert.deepEqual(describe(h.lines, 0, 3), { side: 'new', from: 1, to: 2, code: ['a', 'B'] })
  assert.deepEqual(describe(h.lines, 1, 2), { side: 'old', from: 2, to: 3, code: ['b', 'c'] })
  assert.equal(describe(h.lines, 80, 90), null, 'a run past the end of a hunk that got shorter is nothing, not a crash')
})

test('locate finds the lines again after others came and went above them', () => {
  const at = describe(diff(' a\n+x\n+y\n b')[0].lines, 1, 2)!
  assert.deepEqual(locate(diff(' a\n+new\n+newer\n+x\n+y\n b'), at), { hunk: 0, lo: 3, hi: 4 })
  assert.equal(locate(diff(' a\n+x\n+Y\n b'), at), null, 'one of them was rewritten')
  assert.equal(locate([], at), null)
})

test('locate takes the nearest of several that read the same, and never the other side', () => {
  const twice = diff('+}\n a\n b\n+}\n c')
  const second = describe(twice[0].lines, 3, 3)!
  assert.deepEqual(locate(twice, second), { hunk: 0, lo: 3, hi: 3 })
  const removed = describe(diff(' a\n-gone\n b')[0].lines, 1, 1)!
  assert.equal(locate(diff(' a\n+gone\n b'), removed), null)
})
