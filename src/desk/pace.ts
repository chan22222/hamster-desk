// How often the studio draws, and how well. Every frame costs a good deal more than the picture in
// it: the page, the browser's compositor and the GPU process all wake for it, and at 60 a second
// that alone was half a CPU core for a pane of any size — for an office that is an extra beside a
// terminal, left open all day (docs/design-notes.md › 스튜디오를 그리는 속도). So the rate follows
// what there is to see. Motion the eye follows gets every frame the display has: somebody walking,
// a hamster in the hand or in the air, the camera easing, a story playing, and the user working the
// studio — dragging, zooming, pointing, pressing keys. (0.1.19 held that motion to 60 on the belief
// that more frames are wasted on it; on a 165 Hz screen 60 lands on every third vsync, about 55, and
// the blast read as lag next to the old loop that drew them all.) The savings are where nobody
// follows anything: paws on keyboards (30), an office where nobody works — the sea and the
// breathing (20, and after a couple of minutes of it not at all) — and a studio nobody is looking
// at closely, the window behind another app or the always-on-top mini window that almost never has
// the focus, which goes down further and to a cheaper picture. The compact box in the sidebar goes
// down furthest: it draws only while somebody is doing something.
//
// Pure: the render loop hands in what it knows and gets back a rate and a quality tier, so the
// unit test can walk the whole table without a window (scripts/unit/pace.test.ts).

export type Quality = 'full' | 'saver' | 'compact'

/**
 * What moved in the last frame: `lively`, something the eye follows (somebody walking, a hamster in
 * the hand or in the air, the camera easing, a story); `desk`, only paws on a keyboard, a blinking
 * screen, breathing at work; `still`, nobody is doing anything — what is left is the sea and idle
 * hamsters breathing.
 */
export type Motion = 'lively' | 'desk' | 'still'

export interface PaceInput {
  /** the window has the focus (`document.hasFocus()`) */
  focused: boolean
  /** the studio is in the always-on-top mini window */
  mini: boolean
  /** the studio is the small box in the sidebar (DeskStudio's `compact`) */
  compact: boolean
  motion: Motion
  /** the user worked the studio within the last `INPUT_HOLD_MS` */
  input: boolean
  /** how long it has been `still`, with nobody touching the studio either, ms */
  stillFor: number
}

/**
 * Frames a second for each case; `Infinity` is every frame the display shows. Motion and input are
 * uncapped on purpose: any cap under the display's own rate is what the eye reads as lag there.
 */
export const FPS = { input: Infinity, lively: Infinity, desk: 30, still: 20, backLively: 30, backDesk: 15, backStill: 10 } as const

/**
 * After this long with nobody working and nobody touching the studio, the picture stands: the sea
 * and the breathing stop where they are until a hamster has something to do, or the user comes back
 * to the window or the studio. An evening with the app left open then costs nothing at all.
 */
export const REST_AFTER_MS = 120_000

/**
 * The compact box: hamsters a few dozen pixels high beside a list that says the same in words. A
 * walk reads at 20 frames a second and typing at 12 — half of that while another window has the
 * focus — and with nobody working the picture stands: the loop stops altogether (`still` is 0)
 * until something changes.
 */
export const COMPACT_FPS = { lively: 20, desk: 12, still: 0, backLively: 10, backDesk: 6 } as const

/** how long a pointer move, a wheel step or a key keeps the full rate on after it */
export const INPUT_HOLD_MS = 700

/** The rate to draw at; 0 = not until something changes. Input always gets the display's full rate, even in the mini window, so a drag never stutters. */
export function frameRate(p: PaceInput): number {
  // nothing to drag there, so no input rate either
  if (p.compact) return p.focused || p.motion === 'still' ? COMPACT_FPS[p.motion] : p.motion === 'lively' ? COMPACT_FPS.backLively : COMPACT_FPS.backDesk
  if (p.input) return FPS.input
  if (p.motion === 'still' && p.stillFor >= REST_AFTER_MS) return 0
  if (!p.focused || p.mini) return p.motion === 'lively' ? FPS.backLively : p.motion === 'desk' ? FPS.backDesk : FPS.backStill
  return FPS[p.motion]
}

/**
 * Whether a frame is due, `elapsed` ms after the last one drawn. The browser's frames come on the
 * display's clock, so a budget of exactly 1000/fps would miss every other vsync on a 60 Hz screen
 * by a hair of jitter; a few ms of slack lands 60 on every frame and 30 on every second one there,
 * and never more than the display's own rate. `Infinity` is always due: the display's own rate.
 */
export const JITTER_MS = 4
export const frameDue = (elapsed: number, fps: number): boolean => fps > 0 && elapsed >= 1000 / fps - JITTER_MS

/**
 * How long to sleep before asking the browser for the frame that is due next, `elapsed` ms after
 * the last one drawn: 0 = ask now, `Infinity` = do not (nothing is due until something changes).
 *
 * Asking for every frame and drawing one in eight of them is not free: each request makes the
 * browser run a whole frame of its own — wake the page, the compositor and the GPU process — on a
 * 165 Hz screen 165 times a second for an office drawn at 20. `WAKE_EARLY_MS` before it is due
 * leaves the timer room to be late and still catch the vsync the frame belongs to.
 */
export const WAKE_EARLY_MS = 8
export function sleepFor(elapsed: number, fps: number): number {
  if (fps <= 0) return Infinity
  const wait = 1000 / fps - elapsed - WAKE_EARLY_MS
  return wait > 2 ? wait : 0
}

/**
 * The picture's tier: full while the main window has the focus, the saver behind other apps and in
 * the mini window. `unfocusedFor` is how long the window has been without the focus: switching
 * tiers reallocates the drawing buffer and the shadow map, so a quick alt-tab and back is not worth
 * it — the saver only comes on after `SAVER_AFTER_MS`, and full comes back at once.
 */
export const SAVER_AFTER_MS = 1500
export function qualityFor(p: { mini: boolean; compact?: boolean; unfocusedFor: number }): Quality {
  if (p.compact) return 'compact'
  return p.mini || p.unfocusedFor >= SAVER_AFTER_MS ? 'saver' : 'full'
}

/**
 * What each tier costs. The device pixel ratio is the big lever — a 200 % display at 2 draws
 * four times the pixels of 1, for a picture whose voxels are chunky anyway; 1.5 keeps the edges
 * clean. Then the sun's shadow map, the per-voxel normal tilt (vox/material.ts `setVoxBump`: off
 * skips its branch in every voxel fragment) and the sea's vertex grid.
 *
 * `shadowEvery` is how old the shadow map may get, ms, while nothing `lively` is going on: drawing
 * it is the whole world a second time, and what is left to move in it then is a breath and a leaf.
 * (Anybody changing pose, and any motion the eye follows, has it drawn again at once.)
 */
export const QUALITY = {
  full: { dpr: 1.5, shadow: 2048, shadowEvery: 60, bump: 1, sea: 224 },
  saver: { dpr: 1, shadow: 1024, shadowEvery: 250, bump: 0, sea: 112 },
  // the box in the sidebar is a few hundred pixels wide: its pixels cost nothing (so they keep the
  // display's own sharpness), what costs is everything that does not shrink with the picture
  compact: { dpr: 1.5, shadow: 1024, shadowEvery: Infinity, bump: 0, sea: 56 },
} as const

/** the pixel ratio a tier draws at on a display of ratio `device` — never above the display's own */
export const pixelRatio = (q: Quality, device: number): number => Math.min(device > 0 ? device : 1, QUALITY[q].dpr)
