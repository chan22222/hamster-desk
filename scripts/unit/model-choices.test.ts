// What the UI makes of the catalog the CLI gave (src/session/models.ts): names, ticks, effort levels.
import './dom-shim'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { catalogOf } from '../../electron/model-catalog'
import { FALLBACK_EFFORTS, type ModelCatalog } from '../../shared/events'
import { UI } from '../../shared/i18n'
import { modelSkin } from '../../src/desk/skins'
import { allEfforts, effortsOf, modelAndEffort, modelInfoOf, modelLabel, pickCatalog, splitModels, windowSize } from '../../src/session/models'
import { useDesk } from '../../src/store'

const REAL = JSON.parse(readFileSync(new URL('./fixtures-models.json', import.meta.url), 'utf8')) as { claude_code_version: string; models: unknown[] }
const CATALOG = catalogOf(REAL.models, REAL.claude_code_version, 'default', 1) as ModelCatalog

test('today’s models and the older generations are told apart, each in the CLI’s order', () => {
  const { current, older } = splitModels(CATALOG)
  assert.deepEqual(current.map((m) => m.label), ['Opus 5.6', 'Fable 5.2', 'Sonnet 5.6', 'Haiku 5.5'])
  assert.equal(older[0].label, 'Opus 5.5')
  assert.equal(older.length, 10)
  assert.deepEqual(splitModels(null), { current: [], older: [] })
})

test('the tick goes to exactly the model that runs, not to its family', () => {
  assert.equal(modelInfoOf(CATALOG, 'claude-opus-5-6')?.value, 'opus')
  assert.equal(modelInfoOf(CATALOG, 'claude-opus-5-5')?.value, 'claude-opus-5-5')
  assert.equal(modelInfoOf(CATALOG, 'claude-opus-5')?.value, 'claude-opus-5')
  // a release date, a context variant and the case do not make it another model
  assert.equal(modelInfoOf(CATALOG, 'claude-haiku-4-5')?.label, 'Haiku 4.5')
  assert.equal(modelInfoOf(CATALOG, 'claude-sonnet-5-6-20261201')?.value, 'sonnet')
  assert.equal(modelInfoOf(CATALOG, 'CLAUDE-OPUS-5-6[1m]')?.value, 'opus')
  for (const none of ['claude-mythos-5-1', 'claude-opus-9', '', null]) assert.equal(modelInfoOf(CATALOG, none), null)
  assert.equal(modelInfoOf(null, 'claude-opus-5-6'), null)
})

test('a model is called what the CLI calls it, else what its id spells', () => {
  const renamed = catalogOf([{ value: 'opus', resolvedModel: 'claude-opus-5-6', displayName: 'Opus 5.6 Preview' }], '1', 'default', 1)
  assert.equal(modelLabel(renamed, 'claude-opus-5-6'), 'Opus 5.6 Preview')
  assert.equal(modelLabel(renamed, 'claude-sonnet-7-2'), 'Sonnet 7.2')
  assert.equal(modelLabel(null, null), '')
})

test('the name an id spells is right for every model the CLI lists, and for ones nobody listed', () => {
  for (const m of CATALOG.models) assert.equal(modelSkin(m.id).label, m.label)
  assert.equal(modelSkin('claude-newmodel-7').label, 'Newmodel 7')
  assert.equal(modelSkin('claude-opus-4-20250514').label, 'Opus 4')
  assert.equal(modelSkin('claude-3-5-sonnet-20241022').label, 'Sonnet 3.5')
  assert.equal(modelSkin('us.anthropic.claude-opus-5-6-v1:0').label, 'Opus 5.6')
  assert.equal(modelSkin('opus').label, 'Opus')
  // wears the Fable skin under its own name
  assert.deepEqual([modelSkin('claude-mythos-5-1').family, modelSkin('claude-mythos-5-1').label], ['Fable', 'Mythos 5.1'])
})

test('the effort levels are the running model’s own', () => {
  assert.deepEqual(effortsOf(CATALOG, 'claude-opus-5-6'), ['low', 'medium', 'high', 'xhigh', 'max'])
  assert.deepEqual(effortsOf(CATALOG, 'claude-opus-4-6'), ['low', 'medium', 'high', 'max'])
  assert.deepEqual(effortsOf(CATALOG, 'claude-haiku-4-5-20251001'), [])
  assert.deepEqual(effortsOf(CATALOG, 'claude-newmodel-7'), allEfforts(CATALOG), 'a model not on the list is offered every level')
  assert.deepEqual(effortsOf(null, 'claude-opus-5-6'), FALLBACK_EFFORTS)
})

test('a level left over from another model is not shown on one that has none', () => {
  assert.deepEqual(modelAndEffort(CATALOG, 'claude-opus-5-6', 'high'), ['Opus 5.6', 'high'])
  assert.deepEqual(modelAndEffort(CATALOG, 'claude-haiku-4-5-20251001', 'high'), ['Haiku 4.5'])
  assert.deepEqual(modelAndEffort(CATALOG, null, null), [])
})

test('a context window is said in the unit it is round in', () => {
  assert.deepEqual([200_000, 1_000_000, 1_500_000, 999_999, 800].map(windowSize), ['200k', '1M', '1.5M', '1M', '800'])
  assert.equal(windowSize(null), '')
})

test('an account goes by its own list, and by the newest other one until it has been asked', () => {
  const at = (profileId: string, ts: number): ModelCatalog => ({ ...CATALOG, profileId, ts })
  const by = { default: at('default', 1), 'acc-2': at('acc-2', 9), 'acc-3': at('acc-3', 5) }
  assert.equal(pickCatalog(by, 'default')?.profileId, 'default')
  assert.equal(pickCatalog(by, 'acc-new')?.profileId, 'acc-2')
  assert.equal(pickCatalog({}, 'default'), null)
})

test('the store keeps a list per account and does not go back to an older one', () => {
  const { apply } = useDesk.getState()
  apply({ kind: 'models', ...CATALOG, ts: 10 })
  apply({ kind: 'models', ...CATALOG, ts: 3, models: [] })
  assert.equal(useDesk.getState().modelsByProfile.default.models.length, CATALOG.models.length)
})

test('every description the CLI gives today has its words in every language', () => {
  const said = new Set(CATALOG.models.map((m) => m.description))
  for (const [code, u] of Object.entries(UI)) {
    for (const s of said) assert.ok(u.session.modelHints[s], `${code}: ${s}`)
  }
})
