// The review panel: what is uncommitted in the repository the terminal in front sits in, read as a
// diff, with comments on its lines that go into Claude's prompt. It is the half of working with an
// agent that a terminal is bad at — seeing what it changed, and saying "this line, not like that"
// without retyping the path and the line number.
//
// It reads and never writes (electron/git.ts): no staging, no reverting. The one thing it does to
// the terminal is a paste, and the Enter stays the user's.

import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent, type ReactNode } from 'react'
import type { GitChange, GitChanges, GitDiff } from '@shared/events'
import { useUi, type UiStrings } from '../i18n'
import { FileLog } from '../log/FileLog'
import { changedFiles } from '../log/changed'
import { gitKey, useDesk, type SessionState, type Workspace } from '../store'
import { pathFrom } from '../sidebar/mention'
import { pasteToSession } from '../term/live'
import { IconBranch, IconClose, IconPlus, IconWiden } from '../widgets/icons'
import { listStep } from '../widgets/focus'
import { describe, locate, type Run, type Where } from './anchor'
import { reviewMessage, type ReviewComment } from './message'
import { parseUnified, type ReviewHunk } from './parse'
import './review.css'

/** the working tree changes without an edit event too (a formatter, a branch switch in the terminal) */
const POLL_MS = 5000
/** edits come in bursts; one read after the last of them */
const EDIT_DEBOUNCE_MS = 400

/** Comments not sent yet, by repository: closing the panel or switching tabs is not throwing them away. */
const drafts = new Map<string, ReviewComment[]>()

/** A comment being written: where it points and the text so far. */
interface Draft {
  at: Where
  text: string
}
/** One per file (`repository\nfile`), for the same reason — and Claude may be rewriting the file meanwhile. */
const writing = new Map<string, Draft>()

/**
 * Goes up whenever git is worth asking again: every few seconds while the window is looked at, when
 * it is looked at again, and shortly after an edit.
 */
function useTick(edit: string | null): number {
  const [tick, setTick] = useState(0)
  const bump = useCallback(() => setTick((n) => n + 1), [])
  useEffect(() => {
    const timer = setInterval(() => document.hasFocus() && bump(), POLL_MS)
    window.addEventListener('focus', bump)
    return () => {
      clearInterval(timer)
      window.removeEventListener('focus', bump)
    }
  }, [bump])
  useEffect(() => {
    if (!edit) return
    const timer = setTimeout(bump, EDIT_DEBOUNCE_MS)
    return () => clearTimeout(timer)
  }, [edit, bump])
  return tick
}

/** An answer from git, kept as the same object while it says the same: a poll that finds nothing new renders nothing. */
function useAnswer<T>(ask: (() => Promise<T>) | null, key: string, tick: number): T | null {
  const [got, setGot] = useState<{ key: string; value: T; text: string } | null>(null)
  const askRef = useRef(ask)
  askRef.current = ask
  const keyRef = useRef(key)
  keyRef.current = key
  /** the question still out: a repository slower than the poll would otherwise never get to answer */
  const pending = useRef<string | null>(null)
  useEffect(() => {
    if (!askRef.current || pending.current === key) return
    pending.current = key
    void askRef
      .current()
      .then((value) => {
        if (keyRef.current !== key) return
        const text = JSON.stringify(value)
        setGot((g) => (g && g.key === key && g.text === text ? g : { key, value, text }))
      })
      .catch(() => {}) // main answers with an `error` of its own; this is the window closing
      .finally(() => {
        if (pending.current === key) pending.current = null
      })
  }, [key, tick])
  return got && got.key === key ? got.value : null
}

const slashes = (p: string): string => p.replace(/\\/g, '/')
function splitPath(p: string): { name: string; dir: string } {
  const i = p.lastIndexOf('/')
  return i < 0 ? { name: p, dir: '' } : { name: p.slice(i + 1), dir: p.slice(0, i) }
}

const LETTER: Record<GitChange['status'], string> = { modified: 'M', added: 'A', deleted: 'D', renamed: 'R', untracked: 'U', conflict: '!' }

const FileItem = memo(function FileItem({ f, who, on, tab, u, onPick }: { f: GitChange; who: string | null; on: boolean; tab: number; u: UiStrings; onPick: (path: string) => void }) {
  const { name, dir } = splitPath(f.path)
  const tip = [f.from ? `${f.from} → ${f.path}` : f.path, u.review.status[f.status], who ? u.review.by(who) : ''].filter(Boolean).join('\n')
  return (
    <button className={`rv-file ${on ? 'is-on' : ''}`} role="option" aria-selected={on} tabIndex={tab} title={tip} onClick={() => onPick(f.path)}>
      <span className={`rv-letter is-${f.status}`} aria-hidden="true">
        {LETTER[f.status]}
      </span>
      <span className="rv-name">{name}</span>
      {dir && <span className="rv-dir">{dir}</span>}
      <span className="rv-n">
        {!!f.added && <span className="add">+{f.added}</span>}
        {!!f.removed && <span className="rem">−{f.removed}</span>}
      </span>
    </button>
  )
})

/**
 * Enter adds, Shift+Enter is a new line, Esc drops it. An Enter that ends a Korean composition is
 * not an Enter. What is typed goes into `draft` as it is typed: the box itself comes and goes with
 * the diff around it.
 */
function CommentBox({ draft, grab, u, onAdd, onCancel }: { draft: Draft; grab: { current: boolean }; u: UiStrings; onAdd: () => void; onCancel: () => void }) {
  const [text, setText] = useState(draft.text)
  const ref = useRef<HTMLTextAreaElement>(null)
  const ok = text.trim().length > 0
  useLayoutEffect(() => {
    const el = ref.current
    if (el && grab.current) {
      grab.current = false
      el.focus()
      el.setSelectionRange(el.value.length, el.value.length)
    }
    // moved to another line of a newer diff while being typed in: the next one takes the focus over
    return () => {
      if (el && document.activeElement === el) grab.current = true
    }
  }, [grab])
  /** the keyboard goes on from the hunk the box was in; the box is about to be gone */
  const leave = (then: () => void): void => {
    ref.current?.closest('.rv-diff')?.querySelector<HTMLElement>('.rv-hunk:has(.rv-box) .rv-hunk-add, .rv-hunk-add')?.focus()
    then()
  }
  const onKey = (e: ReactKeyboardEvent<HTMLTextAreaElement>): void => {
    if (e.nativeEvent.isComposing) return
    if (e.key === 'Escape') {
      e.stopPropagation()
      leave(onCancel)
    } else if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      if (ok) leave(onAdd)
    }
  }
  return (
    <div className="rv-box">
      <span className="rv-where">{lineRange(draft.at.from, draft.at.to)}</span>
      <textarea
        ref={ref}
        rows={2}
        value={text}
        placeholder={u.review.placeholder}
        aria-label={u.review.placeholder}
        onChange={(e) => {
          draft.text = e.target.value
          setText(e.target.value)
        }}
        onKeyDown={onKey}
      />
      <span className="rv-box-row">
        <button className="rv-btn" onClick={() => leave(onCancel)}>
          {u.common.cancel}
        </button>
        <button className="rv-btn is-main" disabled={!ok} onClick={() => leave(onAdd)}>
          {u.review.add}
        </button>
      </span>
    </div>
  )
}

function Said({ c, u, onRemove }: { c: ReviewComment; u: UiStrings; onRemove: (id: string) => void }) {
  return (
    <div className="rv-comment">
      <span className="rv-where">{lineRange(c.from, c.to)}</span>
      <span className="rv-said">{c.text}</span>
      <button className="rv-x" title={u.review.remove} aria-label={u.review.remove} onClick={() => onRemove(c.id)}>
        <IconClose size={12} />
      </button>
    </div>
  )
}

const lineRange = (from: number, to: number): string => (from === to ? `${from}` : `${from}–${to}`)

/** One hunk. Its own component, memoized: picking a line renders the hunk it is in, not the file. */
const Hunk = memo(function Hunk({
  h,
  n,
  pick,
  box,
  under,
  u,
  onPick,
  onRemove,
}: {
  h: ReviewHunk
  n: number
  pick: Run | null
  /** the comment being written, under the last picked line */
  box: ReactNode
  /** the comments made here, by the line they stand under */
  under: ReadonlyMap<number, ReviewComment[]> | undefined
  u: UiStrings
  onPick: (hunk: number, line: number, extend: boolean) => void
  onRemove: (id: string) => void
}) {
  // one listener for all the numbers of the hunk; the row carries its index
  const onClick = (e: ReactMouseEvent<HTMLElement>): void => {
    const cell = e.target instanceof HTMLElement ? e.target.closest<HTMLElement>('.rv-no') : null
    if (cell) onPick(n, Number(cell.dataset.i), e.shiftKey)
  }
  return (
    <section className="rv-hunk" onClick={onClick}>
      <header className="rv-hunk-head">
        <span>{h.context || h.header}</span>
        <button className="rv-hunk-add" title={u.review.add} aria-label={u.review.add} onClick={() => onPick(n, -1, false)}>
          <IconPlus size={12} />
        </button>
      </header>
      {h.lines.map((l, i) => (
        <div key={i}>
          <div className={`rv-line is-${l.kind} ${pick && i >= pick.lo && i <= pick.hi ? 'is-picked' : ''}`}>
            <span className="rv-no" data-i={i} title={u.review.lineTip}>
              {l.newNo ?? l.oldNo}
            </span>
            <code>{l.text || ' '}</code>
          </div>
          {under?.get(i)?.map((c) => <Said key={c.id} c={c} u={u} onRemove={onRemove} />)}
          {pick?.hi === i && box}
        </div>
      ))}
    </section>
  )
})

const NONE: readonly ReviewComment[] = []

/** `id` is the file in its repository: what the comment being written is kept under. */
function FileDiff({ id, diff, file, comments, u, onAdd, onRemove }: { id: string; diff: GitDiff | null; file: GitChange; comments: readonly ReviewComment[]; u: UiStrings; onAdd: (c: Omit<ReviewComment, 'id'>) => void; onRemove: (id: string) => void }) {
  const { hunks, binary } = useMemo(() => parseUnified(diff?.text ?? ''), [diff])
  const [draft, setDraft] = useState<Draft | null>(() => writing.get(id) ?? null)
  /** the box may take the focus when it next appears: the user asked for it, or was typing in it */
  const grab = useRef(false)
  const put = useCallback(
    (d: Draft | null): void => {
      if (d) writing.set(id, d)
      else writing.delete(id)
      setDraft(d)
    },
    [id],
  )

  const pick = useMemo(() => (draft ? locate(hunks, draft.at) : null), [hunks, draft])
  const latest = useRef({ draft, pick })
  latest.current = { draft, pick }
  const onPick = useCallback(
    (hunk: number, line: number, extend: boolean): void => {
      const { draft: was, pick: p } = latest.current
      const lines = hunks[hunk].lines
      // the button on a hunk's heading: all of it. Shift: from the picked lines to this one.
      let [lo, hi] = line < 0 ? [0, lines.length - 1] : [line, line]
      if (line >= 0 && extend && p?.hunk === hunk) [lo, hi] = line < p.lo ? [line, p.hi] : [p.lo, line]
      const at = describe(lines, lo, hi)
      if (!at) return
      grab.current = true
      put({ at, text: was?.text ?? '' }) // what is typed already goes along to the new place
    },
    [hunks, put],
  )

  /** the comments by where their lines are now; the ones whose lines are gone stand above the diff */
  const { placed, lost } = useMemo(() => {
    const at = new Map<number, Map<number, ReviewComment[]>>()
    const gone: ReviewComment[] = []
    for (const c of comments) {
      const run = locate(hunks, c)
      if (!run) {
        gone.push(c)
        continue
      }
      const rows = at.get(run.hunk) ?? new Map<number, ReviewComment[]>()
      at.set(run.hunk, rows.set(run.hi, [...(rows.get(run.hi) ?? []), c]))
    }
    return { placed: at, lost: gone }
  }, [hunks, comments])

  const box = useMemo(
    () =>
      draft && (
        <CommentBox
          key={`${draft.at.side}:${draft.at.from}-${draft.at.to}`}
          draft={draft}
          grab={grab}
          u={u}
          onAdd={() => {
            onAdd({ path: file.path, text: draft.text.trim(), ...draft.at })
            put(null)
          }}
          onCancel={() => put(null)}
        />
      ),
    [draft, u, file.path, onAdd, put],
  )

  if (!diff) return <p className="rv-note">{u.files.diffLoading}</p>
  return (
    <>
      {lost.map((c) => (
        <Said key={c.id} c={c} u={u} onRemove={onRemove} />
      ))}
      {!pick && box}
      {diff.error ? (
        <p className="rv-note warn-line">{u.files.diffFailed(diff.error)}</p>
      ) : binary ? (
        <p className="rv-note">{u.review.binary}</p>
      ) : hunks.length === 0 ? (
        <p className="rv-note">{u.review.sameText}</p>
      ) : (
        hunks.map((h, n) => <Hunk key={n} h={h} n={n} pick={pick?.hunk === n ? pick : null} box={pick?.hunk === n ? box : null} under={placed.get(n)} u={u} onPick={onPick} onRemove={onRemove} />)
      )}
      {diff.truncated && <p className="rv-note">{u.files.truncated}</p>}
    </>
  )
}

let seq = 0

export function ReviewPanel({ ws, session, width, narrow, wide, onWide, onClose, onResize, onResizeReset }: {
  ws: Workspace | null
  session: SessionState | null
  width: number
  /** the window has no room for the terminal beside it, so it lies over the terminal */
  narrow: boolean
  /** `넓게 보기`: over the terminal by choice */
  wide: boolean
  onWide: (on: boolean) => void
  onClose: () => void
  onResize: (e: ReactMouseEvent) => void
  onResizeReset: () => void
}) {
  const u = useUi()
  const cover = narrow || wide
  const cwd = ws?.cwd ?? ''
  const edits = session?.edits
  const branch = useDesk((s) => (cwd ? s.git[gitKey(cwd)]?.branch ?? null : null))
  const waiting = useDesk((s) => ws?.ptyId != null && !!s.ptyWaiting[ws.ptyId])
  const tick = useTick(edits?.at(-1)?.id ?? null)

  const bridge = window.desk
  const changes = useAnswer<GitChanges>(cwd && bridge ? () => bridge.git.changes(cwd) : null, cwd, tick)
  const root = changes?.repo ? changes.root : ''

  /** which of them this session edited, and who in it: the path under the root → names */
  const mine = useMemo(() => {
    const m = new Map<string, string>()
    if (!edits || !root) return m
    const under = `${slashes(root).toLowerCase().replace(/\/$/, '')}/`
    for (const f of changedFiles(edits, u.common.mainHamster)) {
      const p = slashes(f.file)
      if (p.toLowerCase().startsWith(under)) m.set(p.slice(under.length).toLowerCase(), [...f.who].join(', '))
    }
    return m
  }, [edits, root, u])

  const [only, setOnly] = useState<'all' | 'session'>('all')
  const all = changes?.files ?? []
  const some = all.some((f) => mine.has(f.path.toLowerCase()))
  const files = only === 'session' && some ? all.filter((f) => mine.has(f.path.toLowerCase())) : all
  const [picked, setPicked] = useState<string | null>(null)
  const file = files.find((f) => f.path === picked) ?? files[0] ?? null
  // The file on screen stays on screen: one that sorts before it would otherwise take its place.
  useEffect(() => {
    if (file) setPicked(file.path)
  }, [file?.path]) // eslint-disable-line react-hooks/exhaustive-deps
  const diff = useAnswer<GitDiff>(
    file && root && bridge ? () => bridge.git.review(root, file.path, file.from, file.status === 'untracked') : null,
    file ? `${root}\n${file.path}\n${file.status}` : '',
    tick,
  )

  const [, redraw] = useState(0)
  const comments = drafts.get(root) ?? NONE
  const setComments = useCallback(
    (next: ReviewComment[]): void => {
      if (next.length) drafts.set(root, next)
      else drafts.delete(root)
      redraw((n) => n + 1)
    },
    [root],
  )
  const add = useCallback((c: Omit<ReviewComment, 'id'>) => setComments([...(drafts.get(root) ?? []), { ...c, id: `c${++seq}` }]), [root, setComments])
  const remove = useCallback((id: string) => setComments((drafts.get(root) ?? []).filter((c) => c.id !== id)), [root, setComments])
  const here = useMemo(() => comments.filter((c) => c.path === file?.path), [comments, file?.path])

  // a new file starts at its top; the same file read again stays where it was
  const bodyRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (bodyRef.current) bodyRef.current.scrollTop = 0
  }, [root, file?.path])

  const listRef = useRef<HTMLDivElement>(null)
  const onListKey = (e: ReactKeyboardEvent<HTMLDivElement>): void => {
    const i = files.findIndex((f) => f.path === file?.path)
    const j = listStep(e.key, i, files.length)
    if (j === null) return
    e.preventDefault()
    const to = Math.max(0, j)
    setPicked(files[to].path)
    listRef.current?.querySelectorAll<HTMLElement>('.rv-file')[to]?.focus()
  }

  const ptyId = ws?.ptyId ?? null
  /** the terminal that turned the comments down: a shell sits in it, whatever the session says */
  const [refused, setRefused] = useState<number | null>(null)
  const why = !session?.info.mine || ptyId === null ? u.review.sendNoClaude : waiting ? u.session.waiting : null
  /** Pasted, not typed: the line breaks stay line breaks, and nothing runs until the user presses Enter. */
  const send = async (): Promise<void> => {
    if (why || ptyId === null || !session) return
    // named from the terminal's folder, which need not be the top of the repository
    const text = reviewMessage(comments.map((c) => ({ ...c, path: pathFrom(`${root}/${c.path}`, cwd) })))
    // Claude Code may have been closed since it was last heard from; the comments are kept then
    if (!(await pasteToSession(ptyId, session.info.pid, text))) {
      setRefused(ptyId)
      return
    }
    setRefused(null)
    setComments([])
    if (wide) onWide(false)
    if (narrow) onClose()
    useDesk.getState().requestTerminalFocus(ptyId)
  }

  const sum = files.reduce((n, f) => ({ added: n.added + (f.added ?? 0), removed: n.removed + (f.removed ?? 0) }), { added: 0, removed: 0 })
  const local = useMemo(() => (edits ? changedFiles(edits, u.common.mainHamster) : null), [edits, u])

  let body
  if (!cwd) body = <p className="rv-note">{u.review.noTerminal}</p>
  else if (!changes) body = <p className="rv-note">{u.common.reading}</p>
  else if (changes.error) body = <p className="rv-note warn-line">{u.review.failed(changes.error)}</p>
  else if (!changes.repo)
    body = (
      <div className="rv-plain">
        <p className="rv-note">{u.review.notRepo}</p>
        <FileLog files={local} cwd={cwd} />
      </div>
    )
  else if (files.length === 0) body = <p className="rv-note">{u.review.clean}</p>
  else
    body = (
      <>
        <div ref={listRef} className="rv-files" role="listbox" aria-label={u.review.title} onKeyDown={onListKey}>
          {files.map((f) => (
            <FileItem key={f.path} f={f} who={mine.get(f.path.toLowerCase()) ?? null} on={f === file} tab={f === file ? 0 : -1} u={u} onPick={setPicked} />
          ))}
          {changes.truncated && <p className="rv-note">{u.review.tooMany}</p>}
        </div>
        <div ref={bodyRef} className="rv-diff">{file && <FileDiff key={`${root}\n${file.path}`} id={`${root}\n${file.path}`} diff={diff} file={file} comments={here} u={u} onAdd={add} onRemove={remove} />}</div>
      </>
    )

  return (
    <aside className={`review ${cover ? 'is-cover' : ''}`} style={cover ? undefined : { width }} aria-label={u.review.title}>
      {!cover && <div className="rv-resize" role="separator" aria-orientation="vertical" aria-label={u.review.width} title={u.review.widthTip} onMouseDown={onResize} onDoubleClick={onResizeReset} />}
      <header className="rv-head">
        <span className="rv-title">{u.review.title}</span>
        {branch && (
          <span className="rv-branch" title={branch}>
            <IconBranch size={12} />
            <span>{branch}</span>
          </span>
        )}
        {files.length > 0 && (
          <span className="rv-n">
            <span className="add">+{sum.added}</span>
            <span className="rem">−{sum.removed}</span>
          </span>
        )}
        <span className="rv-gap" />
        {some && (
          <span className="seg" role="radiogroup" aria-label={u.review.title}>
            {(['all', 'session'] as const).map((k) => (
              <button key={k} className={`seg-btn ${only === k ? 'is-on' : ''}`} role="radio" aria-checked={only === k} onClick={() => setOnly(k)}>
                {u.review[k]}
              </button>
            ))}
          </span>
        )}
        {(wide || !narrow) && ( // a window too narrow for both already gives it all the room
          <button className="icon-btn" data-debug-click="review-wide" aria-pressed={wide} title={wide ? u.review.narrow : u.review.widen} aria-label={wide ? u.review.narrow : u.review.widen} onClick={() => onWide(!wide)}>
            <IconWiden />
          </button>
        )}
        <button className="icon-btn" title={u.common.close} aria-label={u.common.close} onClick={onClose}>
          <IconClose size={14} />
        </button>
      </header>
      {body}
      {comments.length > 0 && (
        <footer className="rv-foot">
          <span className="rv-count">{u.review.pending(comments.length)}</span>
          <button className="rv-btn" onClick={() => setComments([])}>
            {u.review.clear}
          </button>
          <span className="rv-gap" />
          <button className="rv-btn is-main" data-debug-click="review-send" disabled={!!why} title={why ?? u.review.sendTip} onClick={() => void send()}>
            {u.review.send}
          </button>
          <p className={refused !== null && refused === ptyId ? 'rv-foot-note warn-line' : 'rv-foot-note'} role="status">
            {why ?? (refused !== null && refused === ptyId ? u.review.sendNoClaude : u.review.sendTip)}
          </p>
        </footer>
      )}
    </aside>
  )
}
