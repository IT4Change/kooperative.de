import { test, expect } from '@playwright/test'

import { ADMIN } from './helpers/shop'

import type { Page } from '@playwright/test'

/**
 * The legal text editor keeps text and preview scrolled to the same spot, and
 * brings the block being edited into view in the preview. Only a real browser
 * lays text out, so this is checked here rather than in the unit specs.
 *
 * Nothing is saved: the spec runs before legal.spec.ts, which expects no texts.
 */
test.use({ httpCredentials: ADMIN })

/**
 * A long text with uneven density: every third section has a paragraph that
 * wraps over many lines in the narrow textarea, which a plain percentage-based
 * sync gets wrong.
 */
const TEXT = Array.from({ length: 60 }, (_, i) => {
  const n = i + 1
  const body = n % 3 === 0 ? `Langer Absatz ${n}. `.repeat(40) : `Kurzer Absatz ${n}.`
  return `## Abschnitt ${n}\n\n${body}\n\n- Punkt A\n- Punkt B`
}).join('\n\n')

/** Source line (0-based) of a heading in TEXT. */
const lineOf = (n: number) => TEXT.split('\n').indexOf(`## Abschnitt ${n}`)

async function openEditor(page: Page) {
  await page.goto('/admin/legal/impressum')
  const editor = page.getByRole('textbox', { name: 'Text (Markdown)' })
  await editor.fill(TEXT)
  await expect(page.getByTestId('md-preview')).toContainText('Abschnitt 60')
  return editor
}

/** Where a heading sits, measured from the top of the preview's visible area. */
async function headingOffset(page: Page, n: number): Promise<number> {
  return page.evaluate((section) => {
    const box = document.querySelector('[data-testid="md-preview-box"]')!
    const heading = [...box.querySelectorAll('h2')].find(
      (h) => h.textContent === `Abschnitt ${section}`,
    )!
    return heading.getBoundingClientRect().top - box.getBoundingClientRect().top
  }, n)
}

/** Where a source line sits, measured from the top of the textarea's visible area. */
async function lineOffset(page: Page, line: number): Promise<number> {
  return page.evaluate((index) => {
    const textarea = document.querySelector('textarea')!
    const row = document.querySelector('[data-testid="md-mirror"]')!.children[index] as HTMLElement
    return row.offsetTop - textarea.scrollTop
  }, line)
}

test('scrolling the text scrolls the preview to the same section', async ({ page }) => {
  await openEditor(page)

  await page.evaluate((line) => {
    const textarea = document.querySelector('textarea')!
    const row = document.querySelector('[data-testid="md-mirror"]')!.children[line] as HTMLElement
    textarea.scrollTop = row.offsetTop
  }, lineOf(40))

  // The heading the text starts with is at the top of the preview, too
  // (give or take the preview's padding).
  await expect.poll(async () => headingOffset(page, 40)).toBeGreaterThanOrEqual(-5)
  await expect.poll(async () => headingOffset(page, 40)).toBeLessThan(40)
})

test('scrolling the preview scrolls the text to the same section', async ({ page }) => {
  await openEditor(page)

  await page.evaluate(() => {
    const box = document.querySelector('[data-testid="md-preview-box"]')!
    const heading = [...box.querySelectorAll('h2')].find((h) => h.textContent === 'Abschnitt 12')!
    box.scrollTop += heading.getBoundingClientRect().top - box.getBoundingClientRect().top
  })

  await expect.poll(async () => lineOffset(page, lineOf(12))).toBeGreaterThanOrEqual(-5)
  await expect.poll(async () => lineOffset(page, lineOf(12))).toBeLessThan(40)
})

test('moving the caret brings its block into view in the preview', async ({ page }) => {
  const editor = await openEditor(page)
  await page.evaluate(() => {
    document.querySelector('textarea')!.scrollTop = 0
  })

  // Put the caret on the heading of section 50, as a click there would.
  await editor.evaluate((el: HTMLTextAreaElement, text) => {
    const at = el.value.indexOf(text)
    el.focus()
    el.setSelectionRange(at, at)
  }, '## Abschnitt 50')
  await page.keyboard.press('ArrowRight')

  // The browser scrolls the caret into view in the textarea; the preview puts
  // the section at the same height.
  await expect
    .poll(async () => (await headingOffset(page, 50)) - (await lineOffset(page, lineOf(50))))
    .toBeLessThan(40)
  await expect
    .poll(async () => (await headingOffset(page, 50)) - (await lineOffset(page, lineOf(50))))
    .toBeGreaterThan(-40)
})
