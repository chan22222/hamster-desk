// What a shell prints, sent on in batches. ConPTY hands bulk output over in tiny pieces — a build log
// or a `cat` of 60 000 lines came as 21 800 of them, half under a hundred characters — and each piece
// used to be a message to the window of its own and one more search of the screen for a prompt. They
// arrive in bursts, so everything within a few milliseconds goes as one.
//
// The first piece after a pause leaves in the same turn of the event loop: the echo of a typed key
// is never held back, only what comes hard on its heels. No node-pty here, so scripts/unit can test it.

/** at most one batch in this time, ms: well under a frame of a 144 Hz display */
export const BATCH_MS = 4
/** the most text the prompt search gets at once: half of what it remembers (prompt.ts), so no prompt slips past between two looks */
export const SCAN_CHARS = 2000

export class OutputBatch {
  private chunks: string[] = []
  private timer: ReturnType<typeof setTimeout> | null = null
  private soon: ReturnType<typeof setImmediate> | null = null
  private sentAt = -Infinity

  constructor(
    private readonly send: (chunks: readonly string[]) => void,
    private readonly now: () => number = () => performance.now(),
  ) {}

  push(chunk: string): void {
    this.chunks.push(chunk)
    if (this.timer || this.soon) return
    const wait = BATCH_MS - (this.now() - this.sentAt)
    if (wait > 0) this.timer = setTimeout(() => this.flush(), wait)
    else this.soon = setImmediate(() => this.flush())
  }

  /** Send what there is now: before the word that the shell has ended, which must come last. */
  flush(): void {
    if (this.timer) clearTimeout(this.timer)
    if (this.soon) clearImmediate(this.soon)
    this.timer = this.soon = null
    if (!this.chunks.length) return
    const out = this.chunks
    this.chunks = []
    this.sentAt = this.now()
    this.send(out)
  }
}

/** The pieces joined into as few as can be, none longer than `SCAN_CHARS` unless it came that way. */
export function scanParts(chunks: readonly string[]): string[] {
  const parts: string[] = []
  let part = ''
  for (const c of chunks) {
    if (part && part.length + c.length > SCAN_CHARS) {
      parts.push(part)
      part = ''
    }
    part += c
  }
  if (part) parts.push(part)
  return parts
}
