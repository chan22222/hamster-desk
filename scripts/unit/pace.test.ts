// How often the studio draws, and at which quality (src/desk/pace.ts): the whole table of rates,
// what a rate comes to on a real display's vsync clock, how long the loop sleeps between frames, and
// when the picture drops to the cheaper tier and comes back.

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { COMPACT_FPS, FPS, QUALITY, REST_AFTER_MS, SAVER_AFTER_MS, WAKE_EARLY_MS, frameDue, frameRate, pixelRatio, qualityFor, sleepFor, type Motion, type PaceInput } from '../../src/desk/pace'

const MOTIONS: Motion[] = ['lively', 'desk', 'still']
const base: PaceInput = { focused: true, mini: false, compact: false, motion: 'still', input: false, stillFor: 0 }
const rate = (p: Partial<PaceInput>): number => frameRate({ ...base, ...p })

test("the display's own rate for input and for motion, less at the desks and at rest, less again behind other windows and in the mini window", () => {
  // uncapped: 0.1.19 held motion to 60, which a 165 Hz screen draws on every third vsync — lag
  assert.equal(FPS.input, Infinity)
  assert.equal(FPS.lively, Infinity)
  assert.equal(rate({ motion: 'lively' }), FPS.lively)
  assert.equal(rate({ motion: 'desk' }), FPS.desk)
  assert.equal(rate({ motion: 'still' }), FPS.still)
  assert.equal(rate({ focused: false, motion: 'lively' }), FPS.backLively)
  assert.equal(rate({ focused: false, motion: 'desk' }), FPS.backDesk)
  assert.equal(rate({ focused: false, motion: 'still' }), FPS.backStill)
  for (const motion of MOTIONS) assert.equal(rate({ mini: true, motion }), rate({ focused: false, motion }), 'the mini window counts as the background even with the focus')
  // the user at the studio always gets the full rate: a drag must never stutter, not even in mini
  for (const focused of [true, false]) for (const mini of [true, false]) for (const motion of MOTIONS) assert.equal(rate({ focused, mini, motion, input: true, stillFor: REST_AFTER_MS }), FPS.input)
  assert.ok(FPS.lively > FPS.desk && FPS.desk > FPS.still && FPS.backLively > FPS.backDesk && FPS.backDesk > FPS.backStill)
  assert.ok(FPS.backDesk < FPS.desk && FPS.backStill < FPS.still)
})

test('nobody working and nobody touching the studio: after a while the picture stands, whatever the window does', () => {
  for (const focused of [true, false]) for (const mini of [true, false]) {
    assert.ok(rate({ focused, mini, stillFor: REST_AFTER_MS - 1 }) > 0)
    assert.equal(rate({ focused, mini, stillFor: REST_AFTER_MS }), 0)
    // only an office at rest rests: work goes on being drawn however long ago the last touch was
    for (const motion of ['lively', 'desk'] as const) assert.ok(rate({ focused, mini, motion, stillFor: REST_AFTER_MS * 10 }) > 0)
  }
})

test('the compact box has a low cap of its own, and draws nothing while nobody does anything', () => {
  for (const input of [true, false]) {
    for (const motion of MOTIONS) assert.equal(rate({ compact: true, input, motion }), COMPACT_FPS[motion])
    assert.equal(rate({ compact: true, input, focused: false, motion: 'lively' }), COMPACT_FPS.backLively)
    assert.equal(rate({ compact: true, input, focused: false, motion: 'desk' }), COMPACT_FPS.backDesk)
    assert.equal(rate({ compact: true, input, focused: false, motion: 'still' }), 0)
  }
  assert.equal(COMPACT_FPS.still, 0)
  assert.ok(COMPACT_FPS.backLively < COMPACT_FPS.lively && COMPACT_FPS.backDesk < COMPACT_FPS.desk)
  assert.ok(COMPACT_FPS.lively <= 24 && COMPACT_FPS.desk <= COMPACT_FPS.lively)
  assert.equal(frameDue(1e9, 0), false, 'at a rate of 0 no frame is ever due')
})

/** how many frames a second a rate comes to on a display refreshing at `hz`, with ±1 ms of jitter on its clock */
function drawn(fps: number, hz: number): number {
  const vsync = 1000 / hz
  let last = 0
  let frames = 0
  for (let k = 1; k * vsync <= 10_000; k++) {
    const t = k * vsync + (k % 3 === 0 ? 1 : k % 3 === 1 ? -1 : 0)
    if (frameDue(t - last, fps)) {
      frames++
      last = t
    }
  }
  return frames / 10
}

test('on the display clock: 60 is every vsync of a 60 Hz screen, 30 every second, 20 every third — and never more than the screen', () => {
  assert.equal(Math.round(drawn(60, 60)), 60)
  assert.equal(Math.round(drawn(30, 60)), 30)
  assert.equal(Math.round(drawn(20, 60)), 20)
  // the capped rates — the office at rest, the background — hold a fast screen down to about the
  // rate asked for, not run at its own
  for (const hz of [120, 144, 165]) {
    const d60 = drawn(60, hz)
    const d30 = drawn(30, hz)
    assert.ok(d60 >= 55 && d60 <= 75, `60 fps on a ${hz} Hz screen drew ${d60}`)
    assert.ok(d30 >= 27 && d30 <= 37, `30 fps on a ${hz} Hz screen drew ${d30}`)
  }
  assert.ok(drawn(60, 30) <= 30, 'never more frames than the screen shows')
  assert.ok(drawn(Infinity, 30) <= 30, 'not even uncapped')
})

/** the same, for the loop as it runs: asleep on a timer until shortly before a frame is due (a timer up to `late` ms late), then on the display's clock */
function slept(fps: number, hz: number, late: number): { drawn: number; asked: number } {
  const vsync = 1000 / hz
  let last = 0
  let now = 0
  let drawn = 0
  let asked = 0
  while (now < 10_000) {
    const sleep = sleepFor(now - last, fps)
    now += sleep ? sleep + late : 0
    asked++
    now = (Math.floor(now / vsync + 1e-6) + 1) * vsync // the next vsync after asking
    if (!frameDue(now - last, fps)) continue
    drawn++
    last = now
  }
  return { drawn: drawn / 10, asked: asked / 10 }
}

test('asleep between frames, the loop still draws at the rate asked for — and asks the browser for hardly a frame more than it draws', () => {
  for (const hz of [60, 144, 165]) for (const fps of [10, 12, 15, 20, 30]) for (const late of [0, 2, 5]) {
    const r = slept(fps, hz, late)
    // on time, give or take the vsync a frame has to wait for and the slack that catches an early one
    assert.ok(1000 / r.drawn >= 1000 / fps - 4.1 && 1000 / r.drawn <= 1000 / fps + 1000 / hz, `${fps} fps on ${hz} Hz drew ${r.drawn}`)
    assert.ok(r.asked <= r.drawn * 2.1, `${fps} fps on ${hz} Hz asked for ${r.asked} frames to draw ${r.drawn}`)
  }
  assert.equal(sleepFor(0, Infinity), 0, 'uncapped never sleeps')
  assert.equal(sleepFor(0, 60), 1000 / 60 - WAKE_EARLY_MS)
  assert.equal(sleepFor(0, 0), Infinity, 'nothing due: no timer either')
  assert.equal(sleepFor(1000, 20), 0, 'overdue: at once')
})

test('motion and input take every vsync the display has — 165 on a 165 Hz screen, not every third', () => {
  for (const hz of [60, 120, 144, 165]) {
    assert.equal(Math.round(drawn(FPS.lively, hz)), hz, `motion on a ${hz} Hz screen`)
    assert.equal(Math.round(drawn(FPS.input, hz)), hz, `input on a ${hz} Hz screen`)
  }
  assert.ok(frameDue(0, Infinity), 'uncapped is due at once')
})

test('the cheaper picture comes on in the mini window at once, behind other windows only after a while, and goes at once', () => {
  assert.equal(qualityFor({ mini: false, unfocusedFor: 0 }), 'full')
  assert.equal(qualityFor({ mini: true, unfocusedFor: 0 }), 'saver')
  // a quick alt-tab and back is not worth reallocating the buffer and the shadow map twice
  assert.equal(qualityFor({ mini: false, unfocusedFor: SAVER_AFTER_MS - 1 }), 'full')
  assert.equal(qualityFor({ mini: false, unfocusedFor: SAVER_AFTER_MS }), 'saver')
  // the compact box is one tier whatever the window does: a switch would cost more than it saves
  for (const unfocusedFor of [0, SAVER_AFTER_MS]) assert.equal(qualityFor({ mini: false, compact: true, unfocusedFor }), 'compact')
})

test('each tier costs less than the one above it, and the pixel ratio never goes above the display', () => {
  assert.ok(QUALITY.saver.dpr < QUALITY.full.dpr)
  assert.ok(QUALITY.saver.shadow < QUALITY.full.shadow)
  assert.ok(QUALITY.saver.sea < QUALITY.full.sea)
  assert.ok(QUALITY.saver.bump <= QUALITY.full.bump)
  assert.ok(QUALITY.saver.shadowEvery > QUALITY.full.shadowEvery)
  assert.ok(QUALITY.compact.sea < QUALITY.saver.sea && QUALITY.compact.shadow <= QUALITY.saver.shadow)
  assert.equal(QUALITY.compact.shadowEvery, Infinity, 'in the compact box only a change of pose or place redraws the shadows')
  assert.equal(pixelRatio('full', 2), 1.5, 'a 200 % display is drawn at 1.5')
  assert.equal(pixelRatio('full', 1.25), 1.25)
  assert.equal(pixelRatio('full', 1), 1)
  assert.equal(pixelRatio('saver', 2), 1)
  assert.equal(pixelRatio('saver', 0.8), 0.8)
  assert.equal(pixelRatio('full', 0), 1, 'no ratio reported: 1')
})
