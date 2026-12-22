// Who is working in the session in front: the main conversation and its sub-agents, one row each —
// what it runs on, what it is doing and for how long. The studio says the same in pictures; this is
// the part of it one reads, so the studio itself is only a small window above the rows (compact
// DeskStudio), and gone altogether with `햄스터 GUI` off.

import { memo, useEffect, useMemo, useState } from 'react'
import { DeskStudio } from '../desk/DeskStudio'
import { statusDot } from '../desk/anim'
import { formatDuration, useUi } from '../i18n'
import { modelAndEffort, useModelCatalog } from '../session/models'
import { useDesk, type Hamster, type SessionState } from '../store'
import type { LogItem } from '@shared/events'

/** the studio's height in the sidebar */
const SCENE_H = 132

/** resting or gone home: there is no "for how long" worth counting */
const still = (h: Hamster): boolean => h.state === 'idle' || h.state === 'leaving'

/** The clock behind the rows' durations: a second at a time, and only while there is something to count. */
function useNow(on: boolean): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!on) return
    setNow(Date.now())
    const timer = setInterval(() => document.visibilityState === 'visible' && setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [on])
  return now
}

const AgentRow = memo(function AgentRow({ h, last, spec, took, onReveal }: { h: Hamster; last: LogItem | null; spec: string; took: string; onReveal: (logId: string) => void }) {
  const u = useUi()
  const name = h.id === 'main' ? u.common.mainHamster : h.name
  const doing = last && !still(h) ? last.text : u.studio.state[h.state]
  return (
    <button className={`ag-row ${h.id === 'main' ? 'is-main' : ''}`} title={[name, h.id === 'main' ? '' : h.agentType, spec, last?.raw ?? ''].filter(Boolean).join('\n')} disabled={!last} onClick={() => last && onReveal(last.id)}>
      <i className="ag-dot" style={{ background: statusDot(h.state) }} />
      <span className="ag-name">{name}</span>
      <span className="ag-spec">{spec}</span>
      <span className={`ag-doing ${h.state === 'waiting' ? 'is-waiting' : ''}`}>{doing}</span>
      <span className="ag-took">{took}</span>
    </button>
  )
})

export function Agents({ session, scene }: { session: SessionState; scene: boolean }) {
  const catalog = useModelCatalog(session.info.profileId)
  const reveal = useDesk((s) => s.requestLogReveal)
  const sid = session.info.sessionId
  const rows = session.order.map((id) => session.hamsters[id]).filter((h): h is Hamster => !!h)
  const now = useNow(rows.some((h) => !still(h)))
  /** everyone's newest line in the log */
  const last = useMemo(() => {
    const m = new Map<string, LogItem>()
    for (const l of session.log) m.set(l.hid, l)
    return m
  }, [session.log])
  const onReveal = useMemo(() => (logId: string) => reveal(sid, logId), [reveal, sid])
  return (
    <>
      {scene && (
        <div className="ag-scene">
          <DeskStudio session={session} height={SCENE_H} compact />
        </div>
      )}
      {rows.map((h) => (
        <AgentRow key={h.id} h={h} last={last.get(h.id) ?? null} spec={modelAndEffort(catalog, h.model, h.effort).join(' · ')} took={still(h) ? '' : formatDuration(now - h.since)} onReveal={onReveal} />
      ))}
    </>
  )
}
