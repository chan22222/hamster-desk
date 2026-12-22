// Terminal output in batches (electron/pty-batch.ts): nothing lost or out of order, nothing held back
// that has no burst behind it, and no prompt missed because it came in one batch with a lot else.

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { BATCH_MS, OutputBatch, SCAN_CHARS, scanParts } from '../../electron/pty-batch'
import { PromptDetector, WAITING_PATTERNS } from '../../electron/prompt'

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))
const turn = (): Promise<void> => new Promise((r) => setImmediate(() => setImmediate(r)))

test('the first piece leaves in the same turn, a burst behind it as one message, in order', async () => {
  const sent: string[] = []
  let now = 1000
  const b = new OutputBatch((c) => sent.push(c.join('')), () => now)
  b.push('a')
  await turn()
  assert.deepEqual(sent, ['a'], 'the echo of a key waits for no timer')
  for (let i = 0; i < 500; i++) b.push(`${i},`)
  assert.equal(sent.length, 1, 'hard on its heels: held until the batch is due')
  await sleep(BATCH_MS + 20)
  assert.equal(sent.length, 2)
  assert.equal(sent[1], Array.from({ length: 500 }, (_, i) => `${i},`).join(''))
  now += 1000
  b.push('z')
  await turn()
  assert.deepEqual(sent.slice(2), ['z'], 'after a pause at once again')
})

test('flush sends what is waiting now, and only once', async () => {
  const sent: string[] = []
  const b = new OutputBatch((c) => sent.push(c.join('')))
  b.push('last ')
  b.push('words')
  b.flush()
  assert.deepEqual(sent, ['last words'])
  b.flush()
  await sleep(BATCH_MS + 20)
  assert.deepEqual(sent, ['last words'])
})

test('a prompt is found wherever in a batch it is, also cut in two by a chunk border', () => {
  const prompt = WAITING_PATTERNS[0].text
  const filler = (n: number): string[] => Array.from({ length: n }, (_, i) => `line ${i} of the output that goes by\r\n`)
  for (const before of [0, 40, 300]) for (const after of [0, 40, 300]) {
    const half = prompt.length >> 1
    const chunks = [...filler(before), prompt.slice(0, half), prompt.slice(half), ...filler(after)]
    let seen = 0
    const d = new PromptDetector(() => seen++)
    const parts = scanParts(chunks)
    assert.equal(parts.join(''), chunks.join(''))
    for (const p of parts) {
      assert.ok(p.length <= SCAN_CHARS)
      d.feed(p)
    }
    assert.equal(seen, 1, `${before} lines before, ${after} after`)
  }
  assert.deepEqual(scanParts([]), [])
})
