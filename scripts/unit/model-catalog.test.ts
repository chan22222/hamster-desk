// The models an account can pick, as Claude Code itself lists them (electron/model-catalog.ts).
// fixtures-models.json is what CLI 2.1.355 answered on 2026-12-22, cut down to the fields read here.
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import assert from 'node:assert/strict'

const HOME = mkdtempSync(join(tmpdir(), 'hd-models-'))
process.env.HAMSTER_HOME = HOME

import { aliasesOf, catalogOf, catalogPath, loadCatalogs, parseModels, storeCatalog } from '../../electron/model-catalog'
import { tierLadder } from '../../shared/events'

after(() => rmSync(HOME, { recursive: true, force: true }))

const REAL = JSON.parse(readFileSync(new URL('./fixtures-models.json', import.meta.url), 'utf8')) as { claude_code_version: string; models: Record<string, unknown>[] }
const answer = (response: unknown, over: object = {}): string => JSON.stringify({ type: 'control_response', response: { subtype: 'success', request_id: 'models', response, ...over } }) + '\n'

test('the real answer: the CLI’s names, ids, order and levels, with `default` taken for the pointer it is', () => {
  const c = parseModels('{"type":"system"}\n' + answer(REAL), 'acc-2', 1000)
  assert.ok(c)
  assert.equal(c.profileId, 'acc-2')
  assert.equal(c.ts, 1000)
  assert.equal(c.cliVersion, '2.1.355')
  assert.equal(c.defaultId, 'claude-opus-5-6')
  assert.deepEqual(
    c.models.filter((m) => !m.older).map((m) => [m.value, m.id, m.label]),
    [
      ['opus', 'claude-opus-5-6', 'Opus 5.6'],
      ['fable', 'claude-fable-5-2', 'Fable 5.2'],
      ['sonnet', 'claude-sonnet-5-6', 'Sonnet 5.6'],
      ['haiku', 'claude-haiku-5-5', 'Haiku 5.5'],
    ],
  )
  assert.equal(c.models.length, REAL.models.length - 1)
  assert.equal(c.models.some((m) => m.value === 'default'), false)
  assert.deepEqual(c.models.find((m) => m.id === 'claude-opus-4-6')?.efforts, ['low', 'medium', 'high', 'max'])
  assert.deepEqual(c.models.find((m) => m.label === 'Haiku 4.5')?.efforts, [], 'a model without an effort setting has none')
  assert.deepEqual(aliasesOf([c]), ['opus', 'fable', 'sonnet', 'haiku'])
})

test('no answer, a refusal, another question’s answer, a list with nothing usable → null', () => {
  assert.equal(parseModels('', 'x'), null)
  assert.equal(parseModels('{broken "control_response"\n', 'x'), null)
  assert.equal(parseModels(answer(REAL, { subtype: 'error' }), 'x'), null)
  assert.equal(parseModels(answer(REAL, { request_id: 'usage' }), 'x'), null)
  assert.equal(parseModels(answer({ models: [] }), 'x'), null)
  assert.equal(parseModels(answer({}), 'x'), null)
  assert.equal(catalogOf([{ value: 'default', resolvedModel: 'claude-opus-5-6' }], null, 'x', 1), null, 'a pointer to nothing on the list')
})

test('a value is typed into a terminal: one that could end the line or add a word is not taken', () => {
  const bad = ['opus\r', 'opus\n/clear', 'opus /clear', '\x15opus', '', '-p', 'a'.repeat(200), 7, null]
  const c = catalogOf([...bad.map((value) => ({ value, displayName: 'bad' })), { value: 'opus[1m]' }, { value: 'us.anthropic.claude-opus-5-6-v1:0' }], '1', 'x', 1)
  assert.deepEqual(c?.models.map((m) => m.value), ['opus[1m]', 'us.anthropic.claude-opus-5-6-v1:0'])
  // no display name and no resolved id: the value stands in for both
  assert.deepEqual([c?.models[0].label, c?.models[0].id], ['opus[1m]', 'opus[1m]'])
  assert.deepEqual(aliasesOf(c ? [c] : []), [], 'neither is a family alias')
})

test('kept per account and read back the same; a damaged or hand-edited file does no harm', () => {
  assert.deepEqual(loadCatalogs(), {})
  const a = parseModels(answer(REAL), 'default', 5)
  const b = catalogOf([{ value: 'opus', resolvedModel: 'claude-opus-5-6', displayName: 'Opus 5.6' }], '2.1.355', 'acc-2', 6)
  assert.ok(a && b)
  assert.equal(storeCatalog(a), true)
  assert.equal(storeCatalog(b), true)
  assert.deepEqual(loadCatalogs(), { default: a, 'acc-2': b })

  const edited = JSON.parse(readFileSync(catalogPath(), 'utf8')) as Record<string, { models: { value: string }[] }>
  edited['acc-2'].models[0].value = 'opus\r/clear'
  writeFileSync(catalogPath(), JSON.stringify(edited))
  assert.deepEqual(Object.keys(loadCatalogs()), ['default'])

  writeFileSync(catalogPath(), '{"default":')
  assert.deepEqual(loadCatalogs(), {})
})

test('tierLadder: the families on offer, most capable first; all of them while nothing is known', () => {
  assert.deepEqual(tierLadder(['opus', 'fable', 'sonnet', 'haiku']), [['fable', 'opus'], ['opus', 'sonnet'], ['sonnet', 'haiku']])
  assert.deepEqual(tierLadder(['haiku', 'opus', 'saga']), [['opus', 'haiku']])
  assert.equal(tierLadder([]).length, 3)
})
