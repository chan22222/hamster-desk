// git, read-only. Every command here reads: `rev-parse`, `status`, `diff`, and `config` to list
// settings. Nothing writes — no add, commit, checkout, stash or changed setting — because this runs on
// the user's own working tree while they are in the middle of something, and an app that watches must
// not also touch.
//
// Plain node on purpose (no `electron` import): main.ts registers the IPC handlers, and keeping
// this module dependency-free is what lets the unit test run it under `tsx`.
//
// `--no-optional-locks` + `GIT_OPTIONAL_LOCKS=0`, and for `diff` `diff.autoRefreshIndex=false`, are the
// reason a poll every ten seconds is safe: without them git refreshes the index and takes `index.lock`,
// which can collide with a real git command the user is running in the terminal a few pixels away.
//
// Reading is not always *only* reading: a repository's own .git/config can name programs for git to
// run. The poll starts the moment a tab opens in a folder, before anyone has looked at what that folder
// is (an unpacked archive, a clone of a stranger's repo), so what the repository names is switched off
// on the command line, where its config cannot switch it back on:
//   - the fsmonitor hook (`SAFE`), an external diff and a textconv (`DIFF`);
//   - clean, smudge and process filters (`filtersOff`), and the extensions git-lfs would run for it;
//   - a submodule is a repository with a config of its own, so nobody looks inside one: it counts as
//     changed when it is at another commit, not when files in it are edited (`OUTSIDE_ONLY`);
//   - nothing is fetched (`run`): a partial clone would ask its remote for a missing file through
//     whatever `core.sshCommand` says, so here a missing file stays missing.
// What still runs is what the user set up: the filters of their global and system config, and git-lfs
// where a repository has it by its standard commands. The filters are listed once a minute per folder;
// one added to the config in between is seen at the next listing.

import { execFile } from 'node:child_process'
import type { Stats } from 'node:fs'
import { lstat, open, readFile, readlink, realpath } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, relative } from 'node:path'
import { cleanEnv, findOnPath } from './env'
import type { GitChange, GitChanges, GitDiff, GitInfo } from '../shared/events'

/** a big repo on a cold cache is slow; past this the chip is simply not worth a stalled UI */
const TIMEOUT_MS = 5000
const MAX_BUFFER = 2 * 1024 * 1024
/** a diff longer than this is not read in a sidebar anyway */
const DIFF_MAX = 20_000

// the review panel: opened on purpose, and it shows everything, so it may take longer and hold more
const REVIEW_LIMITS: Limits = { timeout: 15_000, maxBuffer: 16 * 1024 * 1024 }
const REVIEW_MAX = 300_000
const FILES_MAX = 500
/** an untracked file is read whole only to count its lines: not a bigger one than this, nor more than this in all */
const COUNT_MAX = 1024 * 1024
const COUNT_TOTAL = 32 * 1024 * 1024
/** how far into a file git looks for a NUL to call it binary */
const BINARY_PROBE = 8000

const WIN = process.platform === 'win32'
/** resolved once: PATH does not change under us, and `git` alone would go through the shell */
const gitBin = findOnPath(WIN ? 'git.exe' : 'git') ?? 'git'

interface Limits {
  timeout: number
  maxBuffer: number
}

interface Run {
  ok: boolean
  out: string
  err: string
  timedOut: boolean
  /** there was more than `maxBuffer`: `out` is the beginning of it */
  cut: boolean
  /** what git exited with; null when it did not get that far */
  code: number | null
}

/**
 * Before every command. `core.fsmonitor=` (empty) is off in every git: new ones read it as a boolean
 * false, old ones as no hook path at all — `false` would be a program named "false" to the latter.
 * `diff.autoRefreshIndex=false`: `diff` does not count its own index refresh among the optional locks —
 * a file that was only touched is enough for it to take `index.lock` and write the index.
 */
const SAFE = ['--no-optional-locks', '-c', 'core.quotepath=false', '-c', 'core.fsmonitor=', '-c', 'diff.autoRefreshIndex=false']
/** of a submodule, only which commit it is at: its files are its own repository's business, and so is its config */
const OUTSIDE_ONLY = '--ignore-submodules=dirty'
/** `diff` never hands the text to a program the repository names */
const DIFF = ['diff', '--no-ext-diff', '--no-textconv', '--submodule=short', OUTSIDE_ONLY]
/** no fetching of what a partial clone left out: the first is git 2.45's word for it, the second leaves older ones no way to connect */
const OFFLINE = { GIT_NO_LAZY_FETCH: '1', GIT_ALLOW_PROTOCOL: 'none' }

function run(args: string[], cwd: string, limits: Limits = { timeout: TIMEOUT_MS, maxBuffer: MAX_BUFFER }): Promise<Run> {
  return new Promise((resolve) => {
    execFile(
      gitBin,
      [...SAFE, ...args],
      { cwd, env: { ...cleanEnv(), GIT_OPTIONAL_LOCKS: '0', ...OFFLINE }, windowsHide: true, ...limits, encoding: 'utf8' },
      (err, stdout, stderr) => {
        const e = err as (Error & { killed?: boolean; code?: number | string }) | null
        resolve({
          ok: !e,
          out: typeof stdout === 'string' ? stdout : '',
          err: e ? (stderr || '').trim() || e.message : '',
          timedOut: !!e?.killed,
          cut: e?.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER',
          code: !e ? 0 : typeof e.code === 'number' ? e.code : null,
        })
      },
    )
  })
}

/** git-lfs as `git lfs install` writes it, with `--skip-smudge` or without */
const LFS: Record<string, readonly string[]> = {
  clean: ['git-lfs clean -- %f'],
  smudge: ['git-lfs smudge -- %f', 'git-lfs smudge --skip -- %f'],
  process: ['git-lfs filter-process', 'git-lfs filter-process --skip'],
}

/**
 * What to put on the command line so that no filter the repository names is run, from what
 * `git config --show-scope -z --get-regexp` lists: scope NUL key LF value NUL.
 *
 * git-lfs by its standard commands is let through (`git lfs install --local`): without it every file it
 * keeps would read as changed. Unless the repository also names an *extension* of it, a program git-lfs
 * then runs on every file, wherever the filter itself comes from — then git-lfs is off as well.
 *
 * `refused` is a filter that cannot be named on the command line: `-c` ends the name at the first `=`,
 * and a name that is not UTF-8 has not arrived here as it is. Such a repository is not looked into.
 */
export function filterOverrides(listing: string): { args: string[]; refused: string | null } {
  const theirs = new Set<string>()
  const lfs = new Set<string>()
  let extended = false
  const fields = listing.split('\0')
  for (let i = 0; i + 1 < fields.length; i += 2) {
    const byRepo = !['system', 'global', 'command'].includes(fields[i])
    const [, key, value] = /^([^\n]*)\n?([^]*)$/.exec(fields[i + 1]) ?? []
    if (byRepo && /^lfs\.extension\./i.test(key)) extended = true
    const m = /^filter\.([^]*)\.(clean|smudge|process)$/.exec(key)
    if (!m || !value) continue
    if (/lfs/i.test(value)) lfs.add(m[1])
    if (byRepo && !LFS[m[2]].includes(value)) theirs.add(m[1])
  }
  if (extended) for (const name of lfs) theirs.add(name)
  const names = [...theirs]
  const refused = names.find((name) => /[=\ufffd]/.test(name)) ?? null
  const off = (name: string): string[] => ['clean=', 'smudge=', 'process=', 'required=false'].flatMap((v) => ['-c', `filter.${name}.${v}`])
  return { args: refused === null ? names.flatMap(off) : [], refused }
}

/** `failed` = the filters are not known, or not to be stopped: then nothing that could run one may be */
interface FiltersOff {
  args: string[]
  failed: Run | null
}

async function askFilters(cwd: string): Promise<FiltersOff> {
  const ask = (...where: string[]): Promise<Run> => run(['config', ...where, '-z', '--get-regexp', '^(filter|lfs)\\.'], cwd)
  const answered = (r: Run): boolean => r.ok || r.code === 1 // 1 = there are none
  const asked = await ask('--show-scope')
  let listing = asked.out
  let failed = answered(asked) ? null : asked
  if (asked.code === 129) {
    // git before 2.26 cannot say where a setting is from: the repository's own files are asked for by
    // name. No answer about a worktree's file is one too old to have it, or a repository without one.
    const [all, local, worktree] = await Promise.all([ask(), ask('--local', '--includes'), ask('--worktree', '--includes')])
    const from = (scope: string, r: Run): string => r.out.split('\0').slice(0, -1).map((rec) => `${scope}\0${rec}\0`).join('')
    listing = from('global', all) + from('local', local) + from('worktree', worktree)
    failed = [all, local].find((r) => !answered(r)) ?? (worktree.timedOut ? worktree : null)
  }
  if (failed) return { args: [], failed: { ...failed, out: '', cut: false } }
  const { args, refused } = filterOverrides(listing)
  if (refused === null) return { args, failed: null }
  return { args, failed: { ok: false, out: '', err: `this repository names a filter that cannot be switched off: ${refused}`, timedOut: false, cut: false, code: null } }
}

/** the polls come every few seconds, and the answer is the same for days */
const FILTERS_MS = 60_000
const filtersAsked = new Map<string, { at: number; answer: Promise<FiltersOff> }>()

function filtersOff(cwd: string): Promise<FiltersOff> {
  const now = performance.now()
  for (const [folder, { at }] of filtersAsked) if (now - at >= FILTERS_MS) filtersAsked.delete(folder)
  const known = filtersAsked.get(cwd)
  if (known) return known.answer
  const answer = askFilters(cwd)
  filtersAsked.set(cwd, { at: now, answer })
  void answer.then((a) => a.failed && filtersAsked.delete(cwd)) // ask again next time
  return answer
}

/** `status` and `diff`, the two that read the files themselves: with the repository's filters off, or not at all. */
async function look(args: string[], cwd: string, limits?: Limits): Promise<Run> {
  const { args: off, failed } = await filtersOff(cwd)
  return failed ?? run([...off, ...args], cwd, limits)
}

const EMPTY: Omit<GitInfo, 'at'> = { repo: false, branch: null, changed: 0, ahead: 0, behind: 0, error: null }

/**
 * Read `git status --porcelain=v1 --branch`.
 *
 * The first line is the branch header — `## main...origin/main [ahead 1, behind 2]`, or
 * `## HEAD (no branch)` on a detached head, or `## No commits yet on main` in a fresh repo.
 * Every other line is one changed path, which is exactly the number the tab chip shows.
 */
export function parseStatus(out: string): { branch: string | null; changed: number; ahead: number; behind: number } {
  let branch: string | null = null
  let ahead = 0
  let behind = 0
  let changed = 0
  for (const raw of out.split('\n')) {
    const line = raw.replace(/\r$/, '')
    if (!line) continue
    if (line.startsWith('## ')) {
      const head = line.slice(3)
      const track = /\[([^\]]*)\]\s*$/.exec(head)
      if (track) {
        const a = /ahead (\d+)/.exec(track[1])
        const b = /behind (\d+)/.exec(track[1])
        if (a) ahead = Number(a[1])
        if (b) behind = Number(b[1])
      }
      const name = head.replace(/\s*\[[^\]]*\]\s*$/, '').split('...')[0].trim()
      branch = name.includes('(no branch)') ? null : name.replace(/^No commits yet on /, '').trim() || null
      continue
    }
    changed++
  }
  return { branch, changed, ahead, behind }
}

/** capture runs are blind: the tagged line is how a screenshot's `⎇ master · 1` can be checked */
function log(line: string): void {
  if (process.env.HAMSTER_CAPTURE) console.log(line)
}

/** Branch, how many paths are dirty and how far from the upstream — one snapshot, read-only. */
export async function gitInfo(cwd: string): Promise<GitInfo> {
  const at = Date.now()
  if (!cwd) return { ...EMPTY, at }
  const t0 = Date.now()
  const inside = await run(['rev-parse', '--is-inside-work-tree'], cwd)
  // not a repo, no git on PATH, folder gone: all the same answer — there is nothing to show
  if (!inside.ok || inside.out.trim() !== 'true') return { ...EMPTY, at: Date.now(), error: inside.timedOut ? 'timeout' : null }

  const status = await look(['status', '--porcelain=v1', '--branch', OUTSIDE_ONLY], cwd)
  if (!status.ok) return { ...EMPTY, repo: true, at: Date.now(), error: status.timedOut ? 'timeout' : status.err || 'status failed' }
  const parsed = parseStatus(status.out)

  let branch = parsed.branch
  // a detached head has no branch name; the short sha is what the terminal prompt would show
  if (!branch || branch === 'HEAD') {
    const head = await run(['rev-parse', '--abbrev-ref', 'HEAD'], cwd)
    const name = head.ok ? head.out.trim() : ''
    if (name && name !== 'HEAD') branch = name
    else {
      const sha = await run(['rev-parse', '--short', 'HEAD'], cwd)
      branch = sha.ok && sha.out.trim() ? sha.out.trim() : branch
    }
  }
  log(`[git] info ${branch ?? '-'} changed=${parsed.changed} (${Date.now() - t0}ms)`)
  return { repo: true, branch, changed: parsed.changed, ahead: parsed.ahead, behind: parsed.behind, at: Date.now(), error: null }
}

/**
 * The working-tree diff of one file, falling back to the staged one — a file the user (or claude)
 * has already `git add`ed still has a diff worth reading, it just is not in `git diff` any more.
 * A file git has never seen has no diff at all, which the caller says in words rather than
 * showing an empty box.
 */
export async function gitDiff(cwd: string, file: string): Promise<GitDiff> {
  const empty: GitDiff = { text: '', truncated: false, untracked: false, error: null }
  if (!cwd || !file) return empty

  const work = await look([...DIFF, '--', file], cwd)
  if (!work.ok) return { ...empty, error: work.timedOut ? 'timeout' : work.err || 'diff failed' }
  let text = work.out
  if (!text.trim()) {
    const staged = await look([...DIFF, '--cached', '--', file], cwd)
    if (staged.ok) text = staged.out
  }
  if (!text.trim()) {
    const st = await look(['status', '--porcelain', OUTSIDE_ONLY, '--', file], cwd)
    if (st.ok && st.out.trimStart().startsWith('??')) return { ...empty, untracked: true }
    return empty
  }
  const truncated = text.length > DIFF_MAX
  log(`[git] diff ${file} ${text.length}${truncated ? ' (cut)' : ''}`)
  return { text: truncated ? text.slice(0, DIFF_MAX) : text, truncated, untracked: false, error: null }
}

// ---- the review panel: every uncommitted file of the repository, and one of them at a time

/**
 * In front of the review's commands. The paths they are given are names, not patterns: a Next.js
 * `[id].tsx` is one file. `safecrlf` only silences a warning per file about line endings.
 */
const REVIEW = ['--literal-pathspecs', '-c', 'core.safecrlf=false', '-c', 'status.renames=true']
/** what a user's own `diff.*` settings would change about the shape of the text is said here instead */
const PATCH = [...DIFF, '--no-color', '--unified=3', '--inter-hunk-context=0']
const NUMSTAT = [...DIFF, '--no-color', '--numstat', '-z']

/** the tree with nothing in it: what a repository with no commits yet is compared against */
const EMPTY_TREE = {
  sha1: '4b825dc642cb6eb9a060e54bf8d69288fbee4904',
  sha256: '6ef19b41225c5369f1c104d45d8d85efa9b057b53b14b4b9b939dd74decc5321',
}

const review = (args: string[], root: string): Promise<Run> => look([...REVIEW, ...args], root, REVIEW_LIMITS)

interface Repo {
  /** null: not in a repository's working tree, for whatever reason */
  root: string | null
  emptyTree: string
  timedOut: boolean
}

async function repoOf(cwd: string): Promise<Repo> {
  // a git that does not know the last question repeats it instead of answering, which is not `sha256` either
  const r = await run(['rev-parse', '--is-inside-work-tree', '--show-toplevel', '--show-object-format'], cwd)
  const [inside, root, format] = r.out.split(/\r?\n/)
  return {
    root: r.ok && inside === 'true' && root ? root : null,
    emptyTree: format === 'sha256' ? EMPTY_TREE.sha256 : EMPTY_TREE.sha1,
    timedOut: r.timedOut,
  }
}

const byPath = (a: { path: string }, b: { path: string }): number => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0)

type StatusEntry = Omit<GitChange, 'added' | 'removed'>

/** What the two letters (index against HEAD, working tree against the index) come to against HEAD. */
function statusOf(x: string, y: string): GitChange['status'] {
  // the file is not there now; one that was only ever in the index leaves no diff, but it is still a change
  if (y === 'D') return 'deleted'
  if (x === 'D') return y === 'A' ? 'modified' : 'deleted' // `git rm --cached`, then `git add -N`
  return x === 'A' || y === 'A' ? 'added' : 'modified'
}

/**
 * Read `git status --porcelain=v2 --branch -z`. `born` is false while the branch has no commit.
 *
 * NUL-separated, so a path is whatever stands between its last fixed field and the NUL, spaces and
 * all, and a rename is followed by a second record with nothing but its old path. A path can be in
 * there twice (`git rm --cached` leaves "deleted" and "untracked"); the tracked half is the one
 * `git diff HEAD` shows, and the one kept here.
 */
export function parseChanges(out: string): { born: boolean; entries: StatusEntry[] } {
  const records = out.split('\0')
  records.pop() // what follows the last NUL: nothing, or the half of a record a cut output ends in
  const entries = new Map<string, StatusEntry>()
  let born = true
  for (let i = 0; i < records.length; i++) {
    const rec = records[i]
    const kind = rec[0]
    /** the record without its first `n` space-separated fields */
    const after = (n: number): string => {
      let at = 0
      while (n-- > 0) at = rec.indexOf(' ', at) + 1
      return rec.slice(at)
    }
    if (rec === '# branch.oid (initial)') born = false
    const [x, y] = [rec[2], rec[3]]
    let entry: StatusEntry | null = null
    if (kind === '1') entry = { path: after(8), from: null, status: statusOf(x, y) }
    else if (kind === '2') {
      const from = records[++i]
      if (from === undefined) break // cut between the two records of a rename
      const path = after(9)
      // R or C, with how alike they are; a copy is a new file, its original is still where it was
      const copy = after(8).startsWith('C')
      entry = { path, from: copy ? null : from, status: y === 'D' ? 'deleted' : copy ? 'added' : 'renamed' }
    } else if (kind === 'u') entry = { path: after(10), from: null, status: 'conflict' }
    // a folder only when it is a repository of its own, which git does not look into: `sub/`
    else if (kind === '?') entry = { path: rec.slice(2).replace(/\/$/, ''), from: null, status: 'untracked' }
    if (entry && !(entry.status === 'untracked' && entries.has(entry.path))) entries.set(entry.path, entry)
  }
  return { born, entries: [...entries.values()] }
}

interface Counts {
  added: number | null
  removed: number | null
  /** the old path, where the diff paired two */
  from: string | null
}

/** Read `git diff --numstat -z`: `added TAB removed TAB path NUL`, or an empty path and then old NUL new NUL. */
export function parseNumstat(out: string): Map<string, Counts> {
  const records = out.split('\0')
  records.pop()
  const counts = new Map<string, Counts>()
  for (let i = 0; i < records.length; i++) {
    const m = /^(\d+|-)\t(\d+|-)\t([^]*)$/.exec(records[i])
    if (!m) continue
    const from = m[3] ? null : records[++i]
    const path = m[3] || records[++i]
    if (path === undefined) break
    counts.set(path, { added: m[1] === '-' ? null : Number(m[1]), removed: m[2] === '-' ? null : Number(m[2]), from: from ?? null })
  }
  return counts
}

/** `fn` over every item, a few at a time. */
async function each<T>(items: readonly T[], atOnce: number, fn: (item: T) => Promise<void>): Promise<void> {
  let next = 0
  const worker = async (): Promise<void> => {
    while (next < items.length) await fn(items[next++])
  }
  await Promise.all(Array.from({ length: Math.min(atOnce, items.length) }, worker))
}

type Realpath = (folder: string) => Promise<string>

const isBinary = (buf: Buffer): boolean => buf.subarray(0, BINARY_PROBE).includes(0)

/**
 * Lines as git counts them (a last one without its newline is one too); null = binary, too big or
 * unreadable, or not in the repository at all: git lists what is behind a junction as if it were.
 */
async function countLines(root: string, path: string, budget: { left: number }, real: Realpath): Promise<number | null> {
  try {
    const at = await locate(root, path, real)
    if (typeof at === 'string') return null
    if (at.stat.isSymbolicLink()) return 1 // to git its content is the path it points to
    if (!at.stat.isFile() || at.stat.size > COUNT_MAX || at.stat.size > budget.left) return null
    budget.left -= at.stat.size
    const buf = await readFile(at.file)
    if (isBinary(buf)) return null
    let lines = 0
    for (let at = buf.indexOf(10); at !== -1; at = buf.indexOf(10, at + 1)) lines++
    return buf.length && buf[buf.length - 1] !== 10 ? lines + 1 : lines
  } catch {
    return null // gone again, or held by another program
  }
}

/**
 * Every uncommitted file of the repository `cwd` is in, from its top folder down, against HEAD.
 *
 * `status` says which files and what they are, `diff --numstat` how many lines. The counts are taken
 * without rename detection, one path at a time, because `diff HEAD` pairs files by what is on disk and
 * `status` by what is staged: the renames `status` reports are counted against their own old path after.
 */
export async function gitChanges(cwd: string): Promise<GitChanges> {
  const none: GitChanges = { repo: false, root: '', files: [], truncated: false, error: null }
  if (!cwd) return none
  const t0 = Date.now()
  const { root, emptyTree, timedOut } = await repoOf(cwd)
  if (!root) return { ...none, error: timedOut ? 'timeout' : null }

  const [status, numstat] = await Promise.all([
    review(['status', '--porcelain=v2', '--branch', '-z', '--untracked-files=all', OUTSIDE_ONLY], root),
    review([...NUMSTAT, '--no-renames', 'HEAD', '--'], root),
  ])
  if (!status.ok && !status.cut) return { ...none, repo: true, root, error: status.timedOut ? 'timeout' : status.err || 'status failed' }

  const { born, entries } = parseChanges(status.out)
  // a folder of unpacked files must not push the edits out of the list
  const last = (e: StatusEntry): number => (e.status === 'untracked' ? 1 : 0)
  const kept = entries.sort((a, b) => last(a) - last(b) || byPath(a, b)).slice(0, FILES_MAX).sort(byPath)

  const plain = born ? numstat : await review([...NUMSTAT, '--no-renames', emptyTree, '--'], root)
  const counted = parseNumstat(plain.out)
  // a path the diff does not name is one whose changes cancel out; without the whole diff nobody knows
  const missing = plain.ok ? 0 : null
  const files: GitChange[] = kept.map((e) => {
    const c = counted.get(e.status === 'deleted' && e.from ? e.from : e.path)
    return { ...e, added: c ? c.added : missing, removed: c ? c.removed : missing }
  })

  const renamed = files.filter((f) => f.status === 'renamed')
  if (renamed.length) {
    const pairs = parseNumstat((await review([...NUMSTAT, '--find-renames', 'HEAD', '--'], root)).out)
    await each(renamed, 8, async (f) => {
      let c = pairs.get(f.path)
      // edited so much since it was staged that the diff no longer sees a rename: compare the two by name
      if (c?.from !== f.from) c = [...parseNumstat((await review([...NUMSTAT, `HEAD:${f.from}`, '--', f.path], root)).out).values()][0]
      f.added = c ? c.added : null
      f.removed = c ? c.removed : null
    })
  }

  const budget = { left: COUNT_TOTAL }
  // hundreds of files, a handful of folders
  const folders = new Map<string, Promise<string>>()
  const real: Realpath = (folder) => {
    const known = folders.get(folder) ?? realpath(folder)
    folders.set(folder, known)
    return known
  }
  await each(files.filter((f) => f.status === 'untracked'), 16, async (f) => {
    f.added = await countLines(root, f.path, budget, real)
    f.removed = f.added === null ? null : 0
  })

  const truncated = status.cut || entries.length > FILES_MAX
  log(`[git] changes ${files.length}${truncated ? ' (cut)' : ''} (${Date.now() - t0}ms)`)
  return { repo: true, root, files, truncated, error: null }
}

/** A path as `gitChanges` writes them: from the root down, never up, and not into `.git`. */
function staysInside(path: string): boolean {
  if (!path || path.includes('\0') || isAbsolute(path)) return false
  // Windows drops a dot or a space at the end of a name (`.git.` is `.git`), and `:` is a drive or a stream
  if (WIN && (path.includes(':') || /[. ](?:[\\/]|$)/.test(path))) return false
  return !path.split(WIN ? /[\\/]/ : '/').some((name) => name === '..' || name.toLowerCase() === '.git')
}

/**
 * The file such a path names on disk. The words of a path are not all there is to it: a folder on the
 * way can be a link (or a junction, or a short name) that ends somewhere else entirely, so the folder
 * is asked where it really is. The file itself is not followed — to git a link is its own content.
 */
async function locate(root: string, path: string, real: Realpath = realpath): Promise<{ file: string; stat: Stats } | 'outside' | 'gone'> {
  try {
    const dir = await real(dirname(join(root, path)))
    const inside = relative(await real(root), dir)
    if (inside && !staysInside(inside)) return 'outside'
    const file = join(dir, basename(path))
    return { file, stat: await lstat(file) }
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code
    if (code === 'ENOENT' || code === 'ENOTDIR') return 'gone'
    throw err
  }
}

/** At most `REVIEW_MAX` characters, whole lines only; `partial` = `text` itself stops in the middle of something. */
function cutAtLine(text: string, partial: boolean): Pick<GitDiff, 'text' | 'truncated'> {
  if (!partial && text.length <= REVIEW_MAX) return { text, truncated: false }
  return { text: text.slice(0, text.lastIndexOf('\n', REVIEW_MAX - 1) + 1), truncated: true }
}

/**
 * An untracked file as the diff it would have once added. Written here rather than asked of
 * `git diff --no-index`: that would read all of it, and it is the one diff that needs nothing from git.
 */
async function untrackedDiff(path: string, file: string, stat: Stats): Promise<Pick<GitDiff, 'text' | 'truncated'>> {
  const link = stat.isSymbolicLink()
  if (!link && !stat.isFile()) return { text: '', truncated: false } // a repository inside this one
  let body: Buffer
  let partial = false
  if (link) body = Buffer.from(await readlink(file))
  else {
    // no character of UTF-16 takes more than three bytes in UTF-8, so this is always enough to fill the cap
    const h = await open(file, 'r')
    try {
      const buf = Buffer.alloc(Math.min(stat.size, REVIEW_MAX * 3) + 1) // one more, to see that there is more
      let size = 0
      for (;;) {
        const { bytesRead } = await h.read(buf, size, buf.length - size, size)
        size += bytesRead
        if (!bytesRead || size === buf.length) break
      }
      body = buf.subarray(0, size)
      partial = size > REVIEW_MAX * 3
    } finally {
      await h.close()
    }
  }
  const head = `diff --git a/${path} b/${path}\nnew file mode ${link ? '120000' : '100644'}\n`
  if (!body.length) return { text: head, truncated: false }
  if (isBinary(body)) return { text: `${head}Binary files /dev/null and b/${path} differ\n`, truncated: false }
  const lines = body.toString('utf8').split('\n')
  const ended = lines[lines.length - 1] === ''
  if (ended) lines.pop()
  const text = `${head}--- /dev/null\n+++ b/${path}\n@@ -0,0 +1${lines.length > 1 ? `,${lines.length}` : ''} @@\n${lines.map((l) => `+${l}\n`).join('')}`
  return cutAtLine(ended ? text : `${text}\\ No newline at end of file\n`, partial)
}

/**
 * One file of `gitChanges` against HEAD, staged and unstaged together, with three lines around each
 * change. `path` and `from` are relative to the top of the repository `root` is in. They come over
 * IPC, so they are checked before anything is read: one that leads out of the repository is refused.
 */
export async function gitReview(root: string, path: string, from: string | null, untracked: boolean): Promise<GitDiff> {
  const empty: GitDiff = { text: '', truncated: false, untracked, error: null }
  if (!root || !path) return empty
  const refused: GitDiff = { ...empty, error: `outside the repository: ${path}` }
  if (!staysInside(path) || (from !== null && !staysInside(from))) return refused

  try {
    const [repo, head] = await Promise.all([repoOf(root), run(['rev-parse', '--verify', '--quiet', 'HEAD'], root)])
    if (!repo.root) return { ...empty, error: repo.timedOut ? 'timeout' : 'not a git repository' }
    const at = await locate(repo.root, path)
    if (at === 'outside') return refused
    if (untracked) return at === 'gone' ? empty : { ...empty, ...(await untrackedDiff(path, at.file, at.stat)) }
    if (head.timedOut) return { ...empty, error: 'timeout' }

    const base = head.ok ? 'HEAD' : repo.emptyTree
    let r: Run | null = null
    if (from !== null && head.ok) {
      // renamed and then deleted: what is left to show is the old file going away
      if (at === 'gone') r = await review([...PATCH, '--no-renames', base, '--', from], repo.root)
      // by name, so it is this pair however little the two have in common by now
      else r = await review([...PATCH, `HEAD:${from}`, '--', path], repo.root)
      // HEAD no longer has the old path (just committed), or it is not a file: whatever git makes of the two
      if (!r.ok && !r.cut && !r.timedOut) r = await review([...PATCH, '--find-renames', base, '--', from, path], repo.root)
    }
    r ??= await review([...PATCH, '--no-renames', base, '--', path], repo.root)
    if (!r.ok && !r.cut) return { ...empty, error: r.timedOut ? 'timeout' : r.err || 'diff failed' }
    const cut = cutAtLine(r.out, r.cut)
    log(`[git] review ${path} ${r.out.length}${cut.truncated ? ' (cut)' : ''}`)
    return { ...empty, ...cut }
  } catch (err) {
    return { ...empty, error: err instanceof Error ? err.message : String(err) } // locked, no permission
  }
}
