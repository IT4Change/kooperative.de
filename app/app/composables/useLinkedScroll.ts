/**
 * Keeps the Markdown textarea and its preview scrolled to the same spot.
 *
 * Both sides are described as monotonic maps from *source line* to *pixel
 * offset*: the textarea by the top of every source line (measured on a hidden
 * mirror, because soft wraps make lines unequally tall), the preview by the
 * blocks the server tagged with `data-line`. Scrolling one side converts its
 * offset to a fractional source line and that line to an offset on the other
 * side, interpolating linearly between neighbouring points. Anchoring on blocks
 * keeps both sides aligned even where Markdown and HTML differ in density —
 * a plain percentage would drift by whole sections in a long legal text.
 */

/** A point of a side's map: source line → pixel offset in its scroll content. */
export interface SyncPoint {
  line: number
  top: number
}

/**
 * Piecewise-linear interpolation through `points` (ascending in `from`),
 * clamped to the first and last point. Where two points share a `from` value
 * the first one wins: a value equal to it is answered by the earlier segment,
 * so no segment of zero width is ever divided by.
 */
export function interpolate(
  points: SyncPoint[],
  value: number,
  from: keyof SyncPoint,
  to: keyof SyncPoint,
): number {
  if (points.length === 0) return 0
  if (value <= points[0][from]) return points[0][to]
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]
    const b = points[i]
    if (value <= b[from]) {
      return a[to] + ((value - a[from]) / (b[from] - a[from])) * (b[to] - a[to])
    }
  }
  return points.at(-1)![to]
}

/**
 * Turns raw anchors into a usable map: sorted by line, framed by the start and
 * end of the content, and with anchors dropped that would make the map run
 * backwards (a block measured above its predecessor, e.g. while the preview is
 * still laying out).
 */
export function normalisePoints(
  anchors: SyncPoint[],
  lineCount: number,
  height: number,
): SyncPoint[] {
  const sorted = [...anchors].sort((a, b) => a.line - b.line)
  const points: SyncPoint[] = [{ line: 0, top: 0 }]
  for (const anchor of sorted) {
    const last = points.at(-1)!
    if (anchor.line >= last.line && anchor.top >= last.top && anchor.line <= lineCount) {
      points.push(anchor)
    }
  }
  points.push({ line: lineCount, top: Math.max(height, points.at(-1)!.top) })
  return points
}

/** Source line (0-based) the caret is on. */
export function caretLine(text: string, caret: number): number {
  let line = 0
  for (let i = 0; i < caret && i < text.length; i++) if (text[i] === '\n') line++
  return line
}

/** What the composable needs to know about one side. */
export interface SyncSide {
  el: () => { scrollTop: number } | undefined
  /** The side's map, freshly measured. */
  measure: () => SyncPoint[]
}

/**
 * The sync itself. The component wires `onSourceScroll`/`onPreviewScroll` to the
 * scroll events, `followCaret` to caret moves and `remeasure` to anything that
 * changes layout (new preview HTML, resize).
 *
 * Setting scrollTop fires a scroll event on the other side; the value written is
 * remembered and the echo it causes ignored, otherwise the two sides would keep
 * correcting each other.
 */
export function useLinkedScroll(options: {
  source: SyncSide
  preview: SyncSide
  text: () => string
  caret: () => number
}) {
  let sourcePoints: SyncPoint[] = []
  let previewPoints: SyncPoint[] = []
  let sourceEcho: number | null = null
  let previewEcho: number | null = null

  function remeasure() {
    sourcePoints = options.source.measure()
    previewPoints = options.preview.measure()
  }

  /** Writes a scrollTop and remembers what the element actually took. */
  function write(el: { scrollTop: number }, top: number): number {
    el.scrollTop = Math.max(0, top)
    return el.scrollTop
  }

  function isEcho(current: number, echo: number | null): boolean {
    return echo !== null && Math.abs(current - echo) < 1
  }

  /** Aligns the preview with where the textarea stands now. */
  function syncFromSource() {
    const source = options.source.el()
    const preview = options.preview.el()
    if (!source || !preview) return
    const line = interpolate(sourcePoints, source.scrollTop, 'top', 'line')
    previewEcho = write(preview, interpolate(previewPoints, line, 'line', 'top'))
  }

  function onSourceScroll() {
    const source = options.source.el()
    if (source && isEcho(source.scrollTop, sourceEcho)) {
      sourceEcho = null
      return
    }
    syncFromSource()
  }

  function onPreviewScroll() {
    const source = options.source.el()
    const preview = options.preview.el()
    if (!source || !preview) return
    if (isEcho(preview.scrollTop, previewEcho)) {
      previewEcho = null
      return
    }
    const line = interpolate(previewPoints, preview.scrollTop, 'top', 'line')
    sourceEcho = write(source, interpolate(sourcePoints, line, 'line', 'top'))
  }

  /**
   * Brings the block the caret is in to the same height in the preview as the
   * caret line has in the textarea — so the text being edited is always in
   * view on both sides, scrolled or not.
   */
  function followCaret() {
    const source = options.source.el()
    const preview = options.preview.el()
    if (!source || !preview) return
    const line = caretLine(options.text(), options.caret())
    const offsetInView = interpolate(sourcePoints, line, 'line', 'top') - source.scrollTop
    previewEcho = write(preview, interpolate(previewPoints, line, 'line', 'top') - offsetInView)
  }

  return { remeasure, syncFromSource, onSourceScroll, onPreviewScroll, followCaret }
}
