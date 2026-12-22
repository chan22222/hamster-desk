// What the UI knows about models — all of it out of the catalog the installed Claude Code gave
// (electron/model-catalog.ts): which ones there are, what they are called, in what order, which
// effort levels each takes. There is no list of models in this app. There was one until 0.1.23,
// copied out of a CLI binary, and it named the wrong generation as soon as the next one came out.
//
// The CLI's one-line descriptions are English; `ui().session.modelHints` (shared/i18n) holds
// translations keyed by the sentence itself, and a sentence it does not know is shown as it came.

import { FALLBACK_EFFORTS, type EffortLevel, type ModelCatalog, type ModelInfo } from '@shared/events'
import { modelSkin } from '../desk/skins'
import { resolveProfileId, useDesk } from '../store'

/**
 * An id without what does not make it another model: the release date on it
 * (`claude-haiku-4-5-20251001`), a `[1m]` context variant, the case.
 */
function bareId(id: string): string {
  return id
    .toLowerCase()
    .replace(/\[[^\]]*\]$/, '')
    .replace(/-\d{8}$/, '')
}

/** The catalog's row for a model id as the transcript or the status line reports it. Exactly that model, never just its family. */
export function modelInfoOf(catalog: ModelCatalog | null, modelId: string | null): ModelInfo | null {
  if (!catalog || !modelId) return null
  const id = bareId(modelId)
  return catalog.models.find((m) => bareId(m.id) === id) ?? null
}

/** What to call a model: the CLI's name for it, else the one its id spells (src/desk/skins.ts). '' for no model. */
export function modelLabel(catalog: ModelCatalog | null, modelId: string | null): string {
  return modelInfoOf(catalog, modelId)?.label ?? modelSkin(modelId).label
}

/** The models of today and the older generations, each in the CLI's order. */
export function splitModels(catalog: ModelCatalog | null): { current: ModelInfo[]; older: ModelInfo[] } {
  const all = catalog?.models ?? []
  return { current: all.filter((m) => !m.older), older: all.filter((m) => m.older) }
}

/** Every level any model of the catalog takes, lowest first: the longest list, plus whatever only another one has. */
export function allEfforts(catalog: ModelCatalog | null): readonly EffortLevel[] {
  const lists = (catalog?.models ?? []).map((m) => m.efforts).sort((a, b) => b.length - a.length)
  const all = [...new Set(lists.flat())]
  return all.length ? all : FALLBACK_EFFORTS
}

/**
 * The levels `/effort` takes on this model — none for one that has no effort setting. A model the
 * catalog does not list (an organisation's own, one newer than the catalog) is offered them all:
 * the CLI turns down what it cannot use.
 */
export function effortsOf(catalog: ModelCatalog | null, modelId: string | null): readonly EffortLevel[] {
  return modelInfoOf(catalog, modelId)?.efforts ?? allEfforts(catalog)
}

/** `Opus 5.6 · high`: the name and, when the model has an effort setting at all, the level it runs at */
export function modelAndEffort(catalog: ModelCatalog | null, modelId: string | null, effort: string | null): string[] {
  const level = effortsOf(catalog, modelId).length > 0 ? effort : null
  return [modelLabel(catalog, modelId), level].filter((s): s is string => !!s)
}

/** `200000` → `200k`, `1000000` → `1M`; the window size is a round number and the exact digits help nobody. */
export function windowSize(n: number | null | undefined): string {
  if (typeof n !== 'number' || !Number.isFinite(n) || n <= 0) return ''
  if (n >= 999_500) return `${Number((n / 1_000_000).toFixed(1))}M`
  return n >= 1000 ? `${Math.round(n / 1000)}k` : String(Math.round(n))
}

/**
 * The catalog to go by for an account: its own — a plan or an organisation can leave models out —
 * or, until that account has been asked, the newest one any other account got from the same CLI.
 */
export function pickCatalog(byProfile: Record<string, ModelCatalog>, profileId: string | null): ModelCatalog | null {
  const own = profileId === null ? undefined : byProfile[profileId]
  if (own) return own
  return Object.values(byProfile).reduce<ModelCatalog | null>((best, c) => (!best || c.ts > best.ts ? c : best), null)
}

export function useModelCatalog(profileId: string | null | undefined): ModelCatalog | null {
  return useDesk((s) => pickCatalog(s.modelsByProfile, profileId ? resolveProfileId(profileId) : null))
}
