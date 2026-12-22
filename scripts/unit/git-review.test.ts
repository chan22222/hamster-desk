// What the review panel asks of git (electron/git.ts), against real repositories: what `status` and
// `diff` print for a rename, a Korean name or a branch with no commit is git's to say, not a fixture's.
//
// They live in one folder under the OS's temp folder and go when the tests are done. The user's own git
// settings are kept out of it, both ways: a file of ours stands in for ~/.gitconfig, which is never
// written, and the name on the commits is given per command.
import { after, describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, symlinkSync, unlinkSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { promisify } from 'node:util'
import { filterOverrides, gitChanges, gitDiff, gitInfo, gitReview, parseChanges, parseNumstat } from '../../electron/git'
import { parseUnified } from '../../src/review/parse'
import type { GitChange } from '../../shared/events'

const TMP = realpathSync.native(mkdtempSync(join(tmpdir(), 'hd-review-')))
// a filter of the user's own, which is theirs to run: what is SHOUTED in the repository is quiet on disk
writeFileSync(join(TMP, 'gitconfig'), '[filter "shout"]\n\tclean = tr a-z A-Z\n')
process.env.GIT_CONFIG_GLOBAL = join(TMP, 'gitconfig')
process.env.GIT_CONFIG_NOSYSTEM = '1'
process.env.GIT_CEILING_DIRECTORIES = TMP // a repository around the temp folder is not ours
after(() => rmSync(TMP, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }))

async function git(cwd: string, ...args: string[]): Promise<string> {
  const { stdout } = await promisify(execFile)('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd, windowsHide: true })
  return stdout
}

function write(root: string, files: Record<string, string | Buffer>): void {
  for (const [path, body] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true })
    writeFileSync(join(root, path), body)
  }
}

/** a new repository; with files, they are its first commit */
async function repo(name: string, files?: Record<string, string | Buffer>): Promise<string> {
  const root = join(TMP, name)
  mkdirSync(root)
  await git(root, 'init', '-q')
  if (files) {
    write(root, files)
    await git(root, 'add', '-A')
    await git(root, 'commit', '-qm', 'first')
  }
  return root
}

/** `git config key value` in that repository, without a process for each */
function setting(root: string, key: string, value: string): void {
  const [section, ...rest] = key.split('.')
  const name = rest.pop()
  appendFileSync(join(root, '.git', 'config'), `[${section}${rest.length ? ` "${rest.join('.')}"` : ''}]\n\t${name} = "${value}"\n`)
}

const count = (n: number, from = 1): string => Array.from({ length: n }, (_, i) => `${from + i}\n`).join('')
/** path, status, +, −, old path */
const row = (f: GitChange): unknown[] => [f.path, f.status, f.added, f.removed, f.from]
/** the changed lines of a review, as a diff shows them */
const changed = (text: string): string[] =>
  parseUnified(text).hunks.flatMap((h) => h.lines.filter((l) => l.kind !== 'ctx').map((l) => (l.kind === 'add' ? '+' : '-') + l.text))

/** one of everything; built once, and only read by the tests */
const main = (async (): Promise<string> => {
  const MAIN = await repo('main', {
    'app/[id].tsx': 'page\n',
    'app/i.tsx': 'other\n',
    'bin.dat': Buffer.from([1, 0, 2]),
    'both.txt': count(20),
    'cancelled.txt': 'same\n',
    'far old.txt': count(30),
    'gone.txt': 'a\nb\n',
    'near old.txt': count(30),
    'moved then gone.txt': count(9),
    'plain.txt': 'a\nb\nc\n',
    'uncached.txt': 'x\n',
    'untouched.txt': 'x\n',
    '하위 폴더/한글 파일.txt': '하나\n둘\n',
  })
  // what is staged …
  write(MAIN, { 'both.txt': `staged\n${count(20)}`, 'cancelled.txt': 'other\n', 'staged new.txt': 'one\n' })
  unlinkSync(join(MAIN, 'uncached.txt'))
  for (const [from, to] of [['near old.txt', 'near new.txt'], ['far old.txt', 'far new.txt'], ['moved then gone.txt', 'moved.txt']]) renameSync(join(MAIN, from), join(MAIN, to))
  await git(MAIN, 'add', '-A')
  // … and what has happened since: a second edit on top, one taken back, a file that is still there,
  // a rename edited a little, and one edited until git itself no longer pairs the two
  write(MAIN, { 'both.txt': `staged\n${count(19)}`, 'cancelled.txt': 'same\n', 'staged new.txt': 'one\ntwo', 'uncached.txt': 'x\n' })
  write(MAIN, { 'near new.txt': `${count(30)}more\n`, 'far new.txt': count(50, 100) })
  unlinkSync(join(MAIN, 'moved.txt'))
  unlinkSync(join(MAIN, 'gone.txt'))
  write(MAIN, { 'app/[id].tsx': 'page 2\n', 'app/i.tsx': 'other 2\n', 'bin.dat': Buffer.from([1, 0, 3]), '하위 폴더/한글 파일.txt': '하나\n셋\n' })
  write(MAIN, { 'new/a b.txt': 'one\ntwo', 'new/깊이/empty.txt': '', 'new/pic.png': Buffer.from([0x89, 0x50, 0, 1]), 'new/big.txt': 'x\n'.repeat(600_000) })
  mkdirSync(join(MAIN, 'nested'))
  await git(join(MAIN, 'nested'), 'init', '-q')
  write(MAIN, { 'nested/inside.txt': 'not ours\n' })
  return MAIN
})()

const EXPECTED = [
  ['app/[id].tsx', 'modified', 1, 1, null],
  ['app/i.tsx', 'modified', 1, 1, null],
  ['bin.dat', 'modified', null, null, null],
  ['both.txt', 'modified', 1, 1, null],
  ['cancelled.txt', 'modified', 0, 0, null],
  ['far new.txt', 'renamed', 50, 30, 'far old.txt'],
  ['gone.txt', 'deleted', 0, 2, null],
  ['moved.txt', 'deleted', 0, 9, 'moved then gone.txt'],
  ['near new.txt', 'renamed', 1, 0, 'near old.txt'],
  ['nested', 'untracked', null, null, null],
  ['new/a b.txt', 'untracked', 2, 0, null],
  ['new/big.txt', 'untracked', null, null, null],
  ['new/pic.png', 'untracked', null, null, null],
  ['new/깊이/empty.txt', 'untracked', 0, 0, null],
  ['staged new.txt', 'added', 2, 0, null],
  ['uncached.txt', 'deleted', 0, 1, null],
  ['하위 폴더/한글 파일.txt', 'modified', 1, 1, null],
]

// almost all of the time is git starting up, so the tests wait for it side by side
describe('git review', { concurrency: 8 }, () => {
  test('gitChanges lists every uncommitted file once, sorted, counted against HEAD', async () => {
    const MAIN = await main
    const c = await gitChanges(MAIN)
    assert.deepEqual({ repo: c.repo, truncated: c.truncated, error: c.error }, { repo: true, truncated: false, error: null })
    assert.equal(c.root, MAIN.replaceAll('\\', '/'))
    assert.deepEqual(c.files.map(row), EXPECTED)
  })

  test('gitChanges answers for the whole repository from a folder inside it', async () => {
    const MAIN = await main
    const c = await gitChanges(join(MAIN, '하위 폴더'))
    assert.equal(c.root, MAIN.replaceAll('\\', '/'))
    assert.deepEqual(c.files.map(row), EXPECTED)
  })

  test('gitReview shows staged and unstaged edits together, with three lines around each', async () => {
    const MAIN = await main
    const d = await gitReview(MAIN, 'both.txt', null, false)
    assert.deepEqual({ truncated: d.truncated, untracked: d.untracked, error: d.error }, { truncated: false, untracked: false, error: null })
    assert.deepEqual(changed(d.text), ['+staged', '-20'])
    assert.deepEqual(parseUnified(d.text).hunks.map((h) => h.lines.length), [4, 4])
    // staged and taken back: a change to git, and nothing to read
    assert.equal((await gitReview(MAIN, 'cancelled.txt', null, false)).text, '')
    assert.deepEqual(changed((await gitReview(MAIN, 'gone.txt', null, false)).text), ['-a', '-b'])
    assert.equal(parseUnified((await gitReview(MAIN, 'bin.dat', null, false)).text).binary, true)
  })

  test('gitReview takes a path as a name: Korean, spaces, and brackets that would be a pattern', async () => {
    const MAIN = await main
    assert.deepEqual(changed((await gitReview(MAIN, '하위 폴더/한글 파일.txt', null, false)).text), ['-둘', '+셋'])
    // as a pattern `[id].tsx` is also `i.tsx`
    assert.deepEqual(changed((await gitReview(MAIN, 'app/[id].tsx', null, false)).text), ['-page', '+page 2'])
  })

  test('gitReview reads a rename against its old path, however little is left of it', async () => {
    const MAIN = await main
    assert.deepEqual(changed((await gitReview(MAIN, 'near new.txt', 'near old.txt', false)).text), ['+more'])
    const far = changed((await gitReview(MAIN, 'far new.txt', 'far old.txt', false)).text)
    assert.deepEqual([far.filter((l) => l[0] === '+').length, far.filter((l) => l[0] === '-').length], [50, 30])
    assert.equal(changed((await gitReview(MAIN, 'moved.txt', 'moved then gone.txt', false)).text).length, 9)
    // the list is a moment old, and the rename has been committed since
    const stale = await gitReview(MAIN, 'untouched.txt', 'never was.txt', false)
    assert.deepEqual([stale.text, stale.error], ['', null])
  })

  test('gitReview reads an untracked file as all added', async () => {
    const MAIN = await main
    const d = await gitReview(MAIN, 'new/a b.txt', null, true)
    assert.equal(d.untracked, true)
    assert.deepEqual(parseUnified(d.text).hunks.map((h) => [h.header, h.lines.map((l) => [l.kind, l.newNo, l.text])]), [['@@ -0,0 +1,2 @@', [['add', 1, 'one'], ['add', 2, 'two']]]])
    assert.match(d.text, /\n\\ No newline at end of file\n$/)
    assert.equal(parseUnified((await gitReview(MAIN, 'new/pic.png', null, true)).text).binary, true)
    for (const path of ['new/깊이/empty.txt', 'nested', 'new/deleted since.txt']) {
      const none = await gitReview(MAIN, path, null, true)
      assert.deepEqual([parseUnified(none.text).hunks.length, none.error], [0, null], path)
    }
  })

  test('gitReview cuts at 300,000 characters, at the end of a line', async () => {
    const MAIN = await main
    const d = await gitReview(MAIN, 'new/big.txt', null, true)
    assert.equal(d.truncated, true)
    assert.ok(d.text.length <= 300_000 && d.text.length > 299_990, `${d.text.length}`)
    assert.ok(d.text.endsWith('\n+x\n'))
    assert.ok(parseUnified(d.text).hunks[0].lines.every((l) => l.text === 'x'))
  })

  test('gitReview refuses a path that leads out of the repository, however it is written', async () => {
    const root = await repo('door', { 'plain.txt': 'x\n' })
    write(TMP, { 'secret.txt': 'secret\n', 'elsewhere/secret.txt': 'secret\n' })
    // a junction needs no rights on Windows; elsewhere the kind is ignored and it is a plain link
    symlinkSync(join(TMP, 'elsewhere'), join(root, 'door'), 'junction')
    const paths = ['../secret.txt', 'new/../../secret.txt', join(TMP, 'secret.txt'), 'door/secret.txt', '.git/config', 'nested/.GIT/config', 'a\0b']
    if (process.platform === 'win32') paths.push('..\\secret.txt', 'C:secret.txt', '\\secret.txt', '.git./config', 'plain.txt:stream')
    for (const path of paths) {
      for (const d of await Promise.all([gitReview(root, path, null, true), gitReview(root, path, null, false)])) {
        assert.deepEqual([d.text, d.error], ['', `outside the repository: ${path}`], path)
      }
    }
    assert.match((await gitReview(root, 'plain.txt', '../secret.txt', false)).error ?? '', /^outside/)
    // git takes a junction for a folder and lists what is behind it; nobody opens it to count its lines
    const behind = process.platform === 'win32' ? ['door/secret.txt', 'untracked', null, null, null] : ['door', 'untracked', 1, 0, null]
    assert.deepEqual((await gitChanges(root)).files.map(row), [behind])
    // and a folder that is no repository has nothing in it to review
    const d = await gitReview(TMP, 'secret.txt', null, true)
    assert.deepEqual([d.text, d.error], ['', 'not a git repository'])
  })

  test('outside a repository there is nothing to list', async () => {
    const none = { repo: false, root: '', files: [], truncated: false, error: null }
    assert.deepEqual(await gitChanges(TMP), none)
    assert.deepEqual(await gitChanges(join(TMP, 'no such folder')), none)
    assert.deepEqual(await gitChanges(''), none)
  })

  test('a repository with no commits yet is compared against nothing', async () => {
    const root = await repo('fresh')
    write(root, { 'staged.txt': 'one\n', 'loose.txt': 'x\ny\n' })
    await git(root, 'add', 'staged.txt')
    write(root, { 'staged.txt': 'one\ntwo\n' })
    const c = await gitChanges(root)
    assert.deepEqual([c.error, ...c.files.map(row)], [null, ['loose.txt', 'untracked', 2, 0, null], ['staged.txt', 'added', 2, 0, null]])
    assert.deepEqual(changed((await gitReview(root, 'staged.txt', null, false)).text), ['+one', '+two'])
    assert.deepEqual(changed((await gitReview(root, 'loose.txt', null, true)).text), ['+x', '+y'])
  })

  test('a file in conflict says so, and its diff has the markers in it', async () => {
    const root = await repo('conflict', { 'a.txt': 'base\n' })
    const first = (await git(root, 'branch', '--show-current')).trim()
    await git(root, 'checkout', '-qb', 'other')
    write(root, { 'a.txt': 'theirs\n' })
    await git(root, 'commit', '-qam', 'theirs')
    await git(root, 'checkout', '-q', first)
    write(root, { 'a.txt': 'ours\n' })
    await git(root, 'commit', '-qam', 'ours')
    await assert.rejects(git(root, 'merge', 'other'))
    assert.deepEqual((await gitChanges(root)).files.map(row), [['a.txt', 'conflict', 4, 0, null]])
    assert.deepEqual(changed((await gitReview(root, 'a.txt', null, false)).text), ['+<<<<<<< HEAD', '+=======', '+theirs', '+>>>>>>> other'])
  })

  test('past 500 files the list is cut, and it is untracked ones that go', async () => {
    const root = await repo('many', { 'z.txt': 'x\n' })
    write(root, { 'z.txt': 'y\n', ...Object.fromEntries(Array.from({ length: 510 }, (_, i) => [`new/${i}.txt`, 'x\n'])) })
    const c = await gitChanges(root)
    assert.deepEqual([c.files.length, c.truncated], [500, true])
    assert.deepEqual(row(c.files[499]), ['z.txt', 'modified', 1, 1, null])
  })

  test('nothing is written and no program the repository names is run', async () => {
    const root = await repo('quiet', { 'a.txt': 'x\n', 'b.txt': 'x\n', '.gitattributes': '*.txt diff=evil\n' })
    const ran = join(TMP, 'ran').replaceAll('\\', '/')
    for (const key of ['core.fsmonitor', 'diff.external', 'diff.evil.command', 'diff.evil.textconv']) setting(root, key, `echo ${key} >> '${ran}'; false`)
    write(root, { 'a.txt': 'y\n' })
    // touched, not edited: this is what makes `git diff` refresh the index, lock and all
    utimesSync(join(root, 'b.txt'), 1_000_000_000, 1_000_000_000)
    const index = readFileSync(join(root, '.git', 'index'))
    await gitInfo(root)
    assert.deepEqual((await gitChanges(root)).files.map((f) => f.path), ['a.txt'])
    assert.deepEqual(changed((await gitReview(root, 'a.txt', null, false)).text), ['-x', '+y'])
    assert.deepEqual(changed((await gitDiff(root, 'a.txt')).text), ['-x', '+y'])
    assert.equal((await gitDiff(root, 'b.txt')).text, '')
    assert.ok(readFileSync(join(root, '.git', 'index')).equals(index), 'the index was rewritten')
    assert.equal(existsSync(ran), false, existsSync(ran) ? readFileSync(ran, 'utf8') : '')
  })

  test('a filter the repository names is not run, wherever and however it names it', async () => {
    const files = ['clean', 'process', 'odd', 'included', 'worktree', 'global']
    const root = await repo('filters', {
      ...Object.fromEntries(files.map((f) => [`${f}.txt`, 'x\n'])),
      '.gitattributes': 'clean.txt filter=clean\nprocess.txt filter=pro.cess\nodd.txt filter=o.d*d"x\nincluded.txt filter=included\nworktree.txt filter=worktree\nglobal.txt filter=shout\n',
    })
    const ran = join(TMP, 'filter-ran').replaceAll('\\', '/')
    const evil = (name: string, kind: string): string => `[filter "${name}"]\n\t${kind} = "echo ${name.slice(0, 5)} >> '${ran}'; cat"\n\trequired\n`
    writeFileSync(join(root, '.git', 'more'), evil('included', 'clean'))
    writeFileSync(join(root, '.git', 'config.worktree'), evil('worktree', 'clean'))
    appendFileSync(join(root, '.git', 'config'), `${evil('clean', 'clean')}${evil('pro.cess', 'process')}${evil('o.d*d\\"x', 'clean')}[include]\n\tpath = more\n[extensions]\n\tworktreeConfig = true\n${evil('shout', 'clean')}`)
    // the same size as before, so that `status` has to read them to tell
    write(root, Object.fromEntries(files.map((f) => [`${f}.txt`, 'y\n'])))
    const paths = files.map((f) => `${f}.txt`).sort()

    const info = await gitInfo(root)
    assert.deepEqual([info.error, info.changed], [null, files.length])
    const c = await gitChanges(root)
    assert.deepEqual([c.error, ...c.files.map(row)], [null, ...paths.map((p) => [p, 'modified', 1, 1, null])])
    // the user's `shout` was at work when global.txt was committed; the repository has put its own program into it since
    for (const p of paths) for (const d of await Promise.all([gitReview(root, p, null, false), gitDiff(root, p)])) assert.deepEqual([d.error, changed(d.text)], [null, [p === 'global.txt' ? '-X' : '-x', '+y']], p)
    assert.equal(existsSync(ran), false, existsSync(ran) ? readFileSync(ran, 'utf8') : '')
  })

  test('a filter that cannot be switched off keeps git away from the files', async () => {
    const root = await repo('refused', { 'a.txt': 'x\n', '.gitattributes': '*.txt filter=a=b\n' })
    const ran = join(TMP, 'refused-ran').replaceAll('\\', '/')
    appendFileSync(join(root, '.git', 'config'), `[filter "a=b"]\n\tclean = "echo ran >> '${ran}'; cat"\n`)
    write(root, { 'a.txt': 'y\n' })
    const answers = await Promise.all([gitInfo(root), gitChanges(root), gitReview(root, 'a.txt', null, false), gitDiff(root, 'a.txt')])
    for (const a of answers) assert.match(a.error ?? '', /cannot be switched off: a=b$/)
    assert.equal(existsSync(ran), false)
  })

  test('the user’s own filter still applies', async () => {
    const root = await repo('shout', { 'a.txt': 'loud\n', 'b.txt': 'loud\n', '.gitattributes': '*.txt filter=shout\n' })
    assert.equal(await git(root, 'show', 'HEAD:a.txt'), 'LOUD\n')
    write(root, { 'a.txt': 'mute\n' })
    // touched: only its filter can say that nothing has changed
    utimesSync(join(root, 'b.txt'), 1_000_000_000, 1_000_000_000)
    const info = await gitInfo(root)
    assert.deepEqual([info.error, info.changed], [null, 1])
    const c = await gitChanges(root)
    assert.deepEqual([c.error, ...c.files.map(row)], [null, ['a.txt', 'modified', 1, 1, null]])
    assert.deepEqual(changed((await gitReview(root, 'a.txt', null, false)).text), ['-LOUD', '+MUTE'])
  })

  test('filterOverrides lets git-lfs through as `git lfs install --local` writes it, and nothing like it', () => {
    const listing = (scope: string, set: Record<string, string>): string => Object.entries(set).map(([k, v]) => `${scope}\0${k}\n${v}\0`).join('')
    const off = (name: string): string[] => ['clean=', 'smudge=', 'process=', 'required=false'].flatMap((v) => ['-c', `filter.${name}.${v}`])
    const args = (l: string): string[] => filterOverrides(l).args
    const lfs = { 'filter.lfs.clean': 'git-lfs clean -- %f', 'filter.lfs.smudge': 'git-lfs smudge -- %f', 'filter.lfs.process': 'git-lfs filter-process', 'filter.lfs.required': 'true' }
    const skip = { ...lfs, 'filter.lfs.smudge': 'git-lfs smudge --skip -- %f', 'filter.lfs.process': 'git-lfs filter-process --skip' }
    for (const set of [lfs, skip]) assert.deepEqual(args(listing('local', set)), [])
    for (const near of ['git-lfs clean -- %f; calc', './git-lfs clean -- %f', 'git-lfs smudge -- %f', ' ']) assert.deepEqual(args(listing('local', { ...lfs, 'filter.lfs.clean': near })), off('lfs'), near)
    // the user's own, whatever they are; one the repository puts its own program into is not theirs any more
    assert.deepEqual(args(listing('global', { 'filter.x.clean': 'x' }) + listing('system', lfs) + listing('command', { 'filter.y.clean': 'y' })), [])
    assert.deepEqual(args(listing('global', { 'filter.x.clean': 'x' }) + listing('worktree', { 'filter.x.process': 'evil' })), off('x'))
    // an extension is a program git-lfs runs: the repository's own turns even the system's git-lfs off
    assert.deepEqual(args(listing('system', lfs) + listing('local', { 'lfs.Extension.x.clean': 'evil' })), off('lfs'))
    assert.deepEqual(args(listing('system', lfs) + listing('global', { 'lfs.extension.x.clean': 'mine' }) + listing('local', { 'lfs.url': 'https://example.com' })), [])
    for (const name of ['a=b', 'a\ufffd']) assert.deepEqual(filterOverrides(listing('local', { [`filter.${name}.clean`]: 'x' })), { args: [], refused: name })
    assert.deepEqual(filterOverrides(''), { args: [], refused: null })
  })

  test('a submodule is not looked into: its config is its own', async () => {
    const root = await repo('super')
    const sub = await repo('super/sub', { 'a.txt': 'x\n', '.gitattributes': '*.txt filter=evil\n' })
    await git(root, 'add', 'sub')
    await git(root, 'commit', '-qm', 'first')
    const ran = join(TMP, 'sub-ran').replaceAll('\\', '/')
    setting(sub, 'filter.evil.clean', `echo ran >> '${ran}'; cat`)
    write(sub, { 'a.txt': 'y\n' })
    assert.deepEqual([(await gitInfo(root)).changed, (await gitChanges(root)).files], [0, []])
    assert.equal((await gitReview(root, 'sub', null, false)).text, '')
    assert.equal((await gitDiff(root, 'sub')).text, '')
    assert.equal(existsSync(ran), false)
    // another commit in it is a change of this repository
    await git(sub, 'commit', '-qm', 'second', '--allow-empty')
    assert.deepEqual((await gitChanges(root)).files.map(row), [['sub', 'modified', 1, 1, null]])
    assert.match(changed((await gitReview(root, 'sub', null, false)).text).join(), /^-Subproject commit \w+,\+Subproject commit \w+$/)
  })

  test('what a partial clone left out is not fetched: the file is there, uncounted', async () => {
    const root = await repo('partial', { 'a.txt': 'x\n', 'b.txt': 'x2\n' })
    const blob = (await git(root, 'rev-parse', 'HEAD:a.txt')).trim()
    rmSync(join(root, '.git', 'objects', blob.slice(0, 2), blob.slice(2)), { force: true })
    const ran = join(TMP, 'ssh-ran').replaceAll('\\', '/')
    for (const [key, value] of [['remote.origin.url', 'ssh://nowhere.invalid/x'], ['remote.origin.promisor', 'true'], ['remote.origin.partialclonefilter', 'blob:none'], ['core.sshCommand', `echo ran >> '${ran}'; false`]]) setting(root, key, value)
    write(root, { 'a.txt': 'longer\n' })
    assert.equal((await gitInfo(root)).changed, 1)
    const c = await gitChanges(root)
    assert.deepEqual([c.error, ...c.files.map(row)], [null, ['a.txt', 'modified', null, null, null]])
    const d = await gitReview(root, 'a.txt', null, false)
    assert.equal(d.text, '')
    assert.match(d.error ?? '', new RegExp(blob))
    assert.equal(existsSync(ran), false)
  })

  test('a user’s own diff settings do not change what is read', async () => {
    const root = await repo('settings', { 'a.txt': count(30), 'b.txt': count(30) })
    for (const [key, value] of [['diff.context', '9'], ['diff.interHunkContext', '20'], ['diff.renames', 'false'], ['status.renames', 'false'], ['status.showUntrackedFiles', 'no'], ['color.ui', 'always'], ['diff.relative', 'true'], ['diff.noprefix', 'true']]) setting(root, key, value)
    write(root, { 'a.txt': `top\n${count(29)}`, 'new/c.txt': 'x\n' })
    await git(root, 'mv', 'b.txt', 'd.txt')
    assert.deepEqual((await gitChanges(join(root, 'new'))).files.map(row), [['a.txt', 'modified', 1, 1, null], ['d.txt', 'renamed', 0, 0, 'b.txt'], ['new/c.txt', 'untracked', 1, 0, null]])
    assert.deepEqual(parseUnified((await gitReview(root, 'a.txt', null, false)).text).hunks.map((h) => h.lines.length), [4, 4])
  })

  test('a line-ending setting costs the reviewer nothing: a CRLF file reads like any other', async () => {
    const root = await repo('crlf', { 'a.txt': 'one\r\ntwo\r\n' })
    write(root, { 'a.txt': 'one\r\n2\r\n', 'b.txt': 'x\r\ny\r\n' })
    assert.deepEqual(changed((await gitReview(root, 'a.txt', null, false)).text), ['-two', '+2'])
    assert.deepEqual(changed((await gitReview(root, 'b.txt', null, true)).text), ['+x', '+y'])
  })

  test('parseChanges and parseNumstat survive output that stops in the middle', () => {
    const edit = '1 .M N... 100644 100644 100644 aaa aaa a b.txt'
    const rename = '2 R. N... 100644 100644 100644 aaa aaa R100 new name.txt'
    const paths = (out: string): (string | null)[][] => parseChanges(out).entries.map((e) => [e.path, e.from])
    assert.deepEqual(paths(`# branch.oid aaa\0${edit}\0${rename}\0old name.txt\0`), [['a b.txt', null], ['new name.txt', 'old name.txt']])
    assert.deepEqual(paths(`${edit}\0${rename}\0old na`), [['a b.txt', null]])
    assert.deepEqual(paths(`${edit}\0? half a pa`), [['a b.txt', null]])
    assert.deepEqual([...parseNumstat('1\t2\ta b.txt\0-\t-\tpic.png\x003\t0\t\0old\0new\x004\t0\tha').entries()], [
      ['a b.txt', { added: 1, removed: 2, from: null }],
      ['pic.png', { added: null, removed: null, from: null }],
      ['new', { added: 3, removed: 0, from: 'old' }],
    ])
  })
})
