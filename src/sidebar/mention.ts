// How a file is named in Claude's prompt: `@src/store.ts`, from the folder the terminal sits in.

const slashes = (p: string): string => p.replace(/\\/g, '/')

/** `file` as somebody standing in `cwd` would write it: relative while it is under there, the whole path otherwise. */
export function pathFrom(file: string, cwd: string): string {
  const f = slashes(file)
  const root = slashes(cwd).replace(/\/+$/, '')
  return root !== '' && f.toLowerCase().startsWith(`${root.toLowerCase()}/`) ? f.slice(root.length + 1) : f
}

/**
 * The `@` mention of a file for a session started in `cwd`. Quoted when the path holds a space,
 * where the mention would otherwise end. The space behind it is so that the next word typed is not
 * part of the path.
 */
export function mentionOf(file: string, cwd: string): string {
  const path = pathFrom(file, cwd)
  return /\s/.test(path) ? `@"${path}" ` : `@${path} `
}
