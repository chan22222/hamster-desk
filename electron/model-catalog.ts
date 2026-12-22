import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import type { ModelCatalog, ModelInfo } from '../shared/events'
import { writeFileAtomic } from './atomic-write'
import { uiPath } from './ui-store'

/**
 * Which models an account can pick, as the installed Claude Code itself says it.
 *
 * Until 0.1.23 this was a table in the source, read once out of a CLI binary — and every new
 * generation made the menu name models that were no longer what the aliases gave. The CLI answers
 * the question over its SDK control channel: an `initialize` request comes back with `models`, the
 * very rows its own `/model` picker shows — the value to type, the id it resolves to, the display
 * name, the one-line description, the effort levels, and which ones are older generations
 * (`overflow`). No model is called, so it costs no tokens. It rides along with the usage query
 * (electron/usage-query.ts), which starts the same headless `claude` every ten minutes anyway.
 *
 * The last answer is kept in ~/.hamster-desk/models.json so the menu is right from the first
 * frame. Free of any `electron` import, so scripts/unit can drive it with tsx.
 */

/** request_id of the `initialize` request in the usage query's stdin */
export const MODELS_REQUEST_ID = 'models'

/** what may be typed after `/model `: the value goes into a terminal, so nothing that could end the line or start another word */
const VALUE_RE = /^[A-Za-z0-9][\w.:@/[\]-]{0,119}$/
const EFFORT_RE = /^[a-z]{2,16}$/
const TEXT_MAX = 120
const MODELS_MAX = 60

const text = (v: unknown): string => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, TEXT_MAX) : '')

function modelInfo(raw: unknown): ModelInfo | null {
  const o = (raw ?? {}) as Record<string, unknown>
  if (typeof o.value !== 'string' || !VALUE_RE.test(o.value)) return null
  const id = typeof o.resolvedModel === 'string' && VALUE_RE.test(o.resolvedModel) ? o.resolvedModel : o.value
  const levels = Array.isArray(o.supportedEffortLevels) ? o.supportedEffortLevels : []
  return {
    value: o.value,
    id,
    label: text(o.displayName) || o.value,
    description: text(o.description),
    efforts: o.supportsEffort === false ? [] : levels.filter((e): e is string => typeof e === 'string' && EFFORT_RE.test(e)),
    older: o.overflow === true,
  }
}

/**
 * The CLI's rows made into a catalog. Its `default` row is a pointer, not one more model: it is
 * taken off the list and remembered as `defaultId`. null when there is not one usable row.
 */
export function catalogOf(rawModels: unknown, cliVersion: unknown, profileId: string, ts: number): ModelCatalog | null {
  if (!Array.isArray(rawModels)) return null
  const all = rawModels.slice(0, MODELS_MAX).map(modelInfo).filter((m): m is ModelInfo => m !== null)
  const models = all.filter((m, i) => m.value !== 'default' && all.findIndex((o) => o.value === m.value) === i)
  if (models.length === 0) return null
  return {
    profileId,
    ts,
    cliVersion: typeof cliVersion === 'string' && cliVersion ? cliVersion : null,
    defaultId: all.find((m) => m.value === 'default' && m.id !== 'default')?.id ?? null,
    models,
  }
}

/** Read the answer to the `initialize` request out of the CLI's stream-json lines. null when there is none. */
export function parseModels(stdout: string, profileId: string, ts = Date.now()): ModelCatalog | null {
  for (const line of stdout.split(/\r?\n/)) {
    const s = line.trim()
    if (!s.startsWith('{') || !s.includes('"control_response"')) continue
    try {
      const env = ((JSON.parse(s) as { response?: unknown }).response ?? {}) as Record<string, unknown>
      if (env.request_id !== MODELS_REQUEST_ID || env.subtype !== 'success') continue
      const r = (env.response ?? {}) as Record<string, unknown>
      return catalogOf(r.models, r.claude_code_version, profileId, ts)
    } catch {
      continue
    }
  }
  return null
}

// ---- the last answers, on disk

/** next to ui.json, so HAMSTER_HOME moves it too */
export const catalogPath = (): string => join(dirname(uiPath()), 'models.json')

/** A stored catalog is checked like a fresh one: the file can be edited by hand, and its values get typed into a terminal. */
function stored(raw: unknown, profileId: string): ModelCatalog | null {
  const o = (raw ?? {}) as Partial<Record<keyof ModelCatalog, unknown>>
  if (!Array.isArray(o.models)) return null
  const rows = (o.models as unknown[]).map((m) => {
    const i = (m ?? {}) as Partial<Record<keyof ModelInfo, unknown>>
    return { value: i.value, resolvedModel: i.id, displayName: i.label, description: i.description, supportedEffortLevels: i.efforts, overflow: i.older }
  })
  const c = catalogOf(rows, o.cliVersion, profileId, typeof o.ts === 'number' && Number.isFinite(o.ts) ? o.ts : 0)
  return c && { ...c, defaultId: typeof o.defaultId === 'string' && VALUE_RE.test(o.defaultId) ? o.defaultId : null }
}

/** Every account's last catalog; {} when the file is missing or damaged — the next answer writes it anew. */
export function loadCatalogs(): Record<string, ModelCatalog> {
  const out: Record<string, ModelCatalog> = {}
  try {
    const j: unknown = JSON.parse(readFileSync(catalogPath(), 'utf8'))
    if (!j || typeof j !== 'object' || Array.isArray(j)) return out
    for (const [id, raw] of Object.entries(j)) {
      const c = stored(raw, id)
      if (c) out[id] = c
    }
  } catch {
    // nothing kept yet
  }
  return out
}

/** Keep one account's catalog. Losing it costs one question at the next start, so a failed write is only reported. */
export function storeCatalog(c: ModelCatalog): boolean {
  try {
    writeFileAtomic(catalogPath(), JSON.stringify({ ...loadCatalogs(), [c.profileId]: c }, null, 1) + '\n')
    return true
  } catch {
    return false
  }
}

/**
 * The aliases that name a family (`opus`, `fable`, …) across the given catalogs: what the Agent
 * tool's `model` option takes. A full id (`claude-opus-5-5`) and a variant (`opus[1m]`) are not.
 */
export function aliasesOf(catalogs: readonly ModelCatalog[]): string[] {
  return [...new Set(catalogs.flatMap((c) => c.models.filter((m) => !m.older && /^[a-z]+$/.test(m.value)).map((m) => m.value)))]
}
