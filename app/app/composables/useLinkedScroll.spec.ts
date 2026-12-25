import { describe, it, expect } from 'vitest'

import { caretLine, interpolate, normalisePoints, useLinkedScroll } from './useLinkedScroll'

import type { SyncPoint } from './useLinkedScroll'

/**
 * The linked scrolling of the legal editor, without a browser: the maps are
 * plain numbers, the elements plain objects with a scrollTop. Whether the
 * measurements match a real layout is the e2e spec's business
 * (e2e/legal-editor.spec.ts).
 */

const p = (line: number, top: number): SyncPoint => ({ line, top })

describe('interpolate', () => {
  const POINTS = [p(0, 0), p(10, 100), p(20, 400)]

  it('maps lines to offsets linearly between points', () => {
    expect(interpolate(POINTS, 5, 'line', 'top')).toBe(50)
    expect(interpolate(POINTS, 15, 'line', 'top')).toBe(250)
  })

  it('maps offsets back to fractional lines', () => {
    expect(interpolate(POINTS, 250, 'top', 'line')).toBe(15)
  })

  it('hits the points themselves exactly', () => {
    expect(interpolate(POINTS, 10, 'line', 'top')).toBe(100)
  })

  it('clamps outside the map', () => {
    expect(interpolate(POINTS, -3, 'line', 'top')).toBe(0)
    expect(interpolate(POINTS, 99, 'line', 'top')).toBe(400)
  })

  it('answers a jump (two points on one line) with the first of them', () => {
    expect(interpolate([p(0, 0), p(0, 20), p(10, 120)], 0, 'line', 'top')).toBe(0)
    expect(interpolate([p(0, 20), p(4, 20), p(4, 60)], 4, 'line', 'top')).toBe(20)
    expect(interpolate([p(0, 20), p(0, 40)], 0.5, 'top', 'line')).toBe(0)
  })

  it('answers 0 for an empty map', () => {
    expect(interpolate([], 7, 'line', 'top')).toBe(0)
  })
})

describe('normalisePoints', () => {
  it('sorts the anchors and frames them with start and end', () => {
    expect(normalisePoints([p(8, 300), p(2, 50)], 10, 500)).toStrictEqual([
      p(0, 0),
      p(2, 50),
      p(8, 300),
      p(10, 500),
    ])
  })

  it('drops anchors that would make the map run backwards', () => {
    expect(normalisePoints([p(2, 50), p(4, 30), p(6, 90)], 10, 500)).toStrictEqual([
      p(0, 0),
      p(2, 50),
      p(6, 90),
      p(10, 500),
    ])
  })

  it('drops anchors beyond the text, e.g. from a preview of an older text', () => {
    expect(normalisePoints([p(3, 40), p(30, 900)], 10, 500)).toStrictEqual([
      p(0, 0),
      p(3, 40),
      p(10, 500),
    ])
  })

  it('never lets the end lie above the last anchor', () => {
    expect(normalisePoints([p(9, 600)], 10, 500).at(-1)).toStrictEqual(p(10, 600))
  })
})

describe('caretLine', () => {
  it('counts the line breaks before the caret', () => {
    expect(caretLine('a\nb\nc', 0)).toBe(0)
    expect(caretLine('a\nb\nc', 2)).toBe(1)
    expect(caretLine('a\nb\nc', 4)).toBe(2)
  })

  it('stops at the end of the text', () => {
    expect(caretLine('a\nb', 99)).toBe(1)
  })
})

describe('useLinkedScroll', () => {
  /** A scroll container that clamps like a real one. */
  function box(max: number) {
    let top = 0
    return {
      get scrollTop() {
        return top
      },
      set scrollTop(value: number) {
        top = Math.min(max, Math.max(0, value))
      },
    }
  }

  // Source: 10 px per line; preview: twice as tall, so line 30 sits at 600.
  const SOURCE = [p(0, 0), p(30, 300), p(60, 600)]
  const PREVIEW = [p(0, 0), p(30, 600), p(60, 1200)]

  function setup(over: { text?: string; caret?: number; missing?: boolean } = {}) {
    const source = box(500)
    const preview = box(1000)
    const sync = useLinkedScroll({
      source: { el: () => (over.missing ? undefined : source), measure: () => SOURCE },
      preview: { el: () => preview, measure: () => PREVIEW },
      text: () => over.text ?? '',
      caret: () => over.caret ?? 0,
    })
    sync.remeasure()
    return { source, preview, sync }
  }

  it('scrolls the preview to the line the text stands at', () => {
    const { source, preview, sync } = setup()

    source.scrollTop = 300
    sync.onSourceScroll()

    expect(preview.scrollTop).toBe(600)
  })

  it('scrolls the text to the line the preview stands at', () => {
    const { source, preview, sync } = setup()

    preview.scrollTop = 300
    sync.onPreviewScroll()

    expect(source.scrollTop).toBe(150)
  })

  it('ignores the scroll event its own write causes on the other side', () => {
    const { source, preview, sync } = setup()
    source.scrollTop = 300
    sync.onSourceScroll()

    // The echo: the preview reports the position the sync just set.
    sync.onPreviewScroll()
    expect(source.scrollTop).toBe(300)

    // The next real scroll on the preview counts again.
    preview.scrollTop = 200
    sync.onPreviewScroll()
    expect(source.scrollTop).toBe(100)
  })

  it('ignores the echo on the text side as well', () => {
    const { source, preview, sync } = setup()
    preview.scrollTop = 300
    sync.onPreviewScroll()

    sync.onSourceScroll()
    expect(preview.scrollTop).toBe(300)

    source.scrollTop = 50
    sync.onSourceScroll()
    expect(preview.scrollTop).toBe(100)
  })

  it('remembers where a clamped write actually landed', () => {
    const { source, preview, sync } = setup()

    source.scrollTop = 500 // line 50 → 1000 in the preview, its maximum
    sync.onSourceScroll()
    expect(preview.scrollTop).toBe(1000)

    sync.onPreviewScroll()
    expect(source.scrollTop).toBe(500)
  })

  it('aligns the preview without waiting for a scroll event', () => {
    const { source, preview, sync } = setup()
    source.scrollTop = 100

    sync.syncFromSource()

    expect(preview.scrollTop).toBe(200)
  })

  it('puts the caret block at the height the caret line has in the text', () => {
    const text = 'x\n'.repeat(40)
    const { source, preview, sync } = setup({ text, caret: text.indexOf('x', 60) })
    source.scrollTop = 200 // caret line 30 sits 100 px into the view

    sync.followCaret()

    expect(preview.scrollTop).toBe(500)
  })

  it('does nothing while an element is missing', () => {
    const { preview, sync } = setup({ missing: true })

    sync.onSourceScroll()
    sync.onPreviewScroll()
    sync.syncFromSource()
    sync.followCaret()

    expect(preview.scrollTop).toBe(0)
  })
})
