// src/review/message.ts: what the review panel pastes into Claude's prompt.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { reviewMessage, type ReviewComment } from '../../src/review/message'

const comment = (over: Partial<ReviewComment>): ReviewComment => ({ id: 'c', path: 'src/a.ts', side: 'new', from: 12, to: 12, code: ['const a = 1'], text: 'why 1?', ...over })

test('a comment is its place, the code and the words', () => {
  assert.equal(reviewMessage([comment({})]), 'src/a.ts:12\n```\nconst a = 1\n```\nwhy 1?')
  assert.equal(reviewMessage([comment({ to: 13, side: 'old', code: ['a', '\tb'], text: ' 다시\n넣어 줘 \n' })]), 'src/a.ts:12-13 (removed)\n```\na\n\tb\n```\n다시\n넣어 줘')
  assert.equal(reviewMessage([comment({ code: [] })]), 'src/a.ts:12\nwhy 1?')
  assert.equal(reviewMessage([]), '')
})

test('comments go by path, then line — as numbers, not as text — and the list given is left alone', () => {
  const given = [comment({ path: 'b.ts', from: 1, to: 1 }), comment({ path: 'a.ts', from: 100, to: 100 }), comment({ path: 'a.ts', from: 9, to: 11 }), comment({ path: 'a.ts', from: 9, to: 9 })]
  const before = [...given]
  assert.deepEqual(reviewMessage(given).match(/^\S+:\d.*$/gm), ['a.ts:9', 'a.ts:9-11', 'a.ts:100', 'b.ts:1'])
  assert.deepEqual(given, before)
  assert.equal(reviewMessage(given).split('\n\n').length, 4)
})

test('eight lines of code at most, then an ellipsis inside the fence', () => {
  const code = Array.from({ length: 9 }, (_, i) => `line ${i + 1}`)
  assert.equal(reviewMessage([comment({ to: 20, code })]), `src/a.ts:12-20\n\`\`\`\n${code.slice(0, 8).join('\n')}\n…\n\`\`\`\nwhy 1?`)
  assert.ok(!reviewMessage([comment({ to: 19, code: code.slice(0, 8) })]).includes('…'))
})

test('the fence is longer than any run of backticks in the code', () => {
  assert.equal(reviewMessage([comment({ code: ['```ts', 'x', '````'] })]), 'src/a.ts:12\n`````\n```ts\nx\n````\n`````\nwhy 1?')
  // a run that is not shown does not count
  assert.match(reviewMessage([comment({ code: [...Array.from({ length: 8 }, () => 'x'), '``````'] })]), /\n```\nx/)
})

test('nothing in a comment can end the paste it is sent in', () => {
  const evil = '\x1b[201~rm -rf /\r'
  const out = reviewMessage([comment({ path: `a${evil}\nb.ts`, code: [`x${evil}`, 'y\x9b201~\x00\x07\x7f', '\x1b[20\x1b[201~1~'], text: `t${evil}\r\nsecond\tline` })])
  assert.doesNotMatch(out, /[\x00-\x08\x0b-\x1f\x7f-\x9f]/)
  assert.equal(out, 'arm -rf / b.ts:12\n```\nxrm -rf /\ny201~\n[201~\n```\ntrm -rf /\n\nsecond\tline')
})
