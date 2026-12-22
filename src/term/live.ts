// The terminals on screen, by pty id: how another part of the window (the review panel) hands text
// to the program running in one. Only `Terminal.tsx` knows what that program asked for.

/** Pastes `text`, or answers `false` and types nothing. */
type Paste = (text: string) => boolean

const live = new Map<number, Paste>()

/** Called by a terminal once its shell is up; the answer takes it off again. */
export function registerPaste(ptyId: number, paste: Paste): () => void {
  live.set(ptyId, paste)
  return () => {
    if (live.get(ptyId) === paste) live.delete(ptyId)
  }
}

/**
 * Text of several lines for the prompt of the Claude Code session in this terminal, never for a shell.
 *
 * To a shell every line break is an Enter, so two things have to be true. The program asked for
 * bracketed paste: Claude Code does, PowerShell and cmd do not. And the session's own process is
 * alive this moment: one that was killed leaves the mode switched on behind it, and the list of
 * sessions only hears of its end a couple of seconds later. `false` means nothing was typed.
 */
export async function pasteToSession(ptyId: number, pid: number, text: string): Promise<boolean> {
  if (!(await window.desk?.processAlive(pid))) return false
  return live.get(ptyId)?.(text) ?? false
}
