import { findPlaceholders, renderLegalMarkdown } from '../../../../utils/legalMarkdown'
import { readLegalMarkdown } from '../../../../utils/legalRequest'

/**
 * Renders Markdown exactly as saving would, without saving. The editor's preview
 * goes through here so that what the operator sees is what both shops will print.
 * The one addition: blocks carry their source line (`data-line`), which the
 * editor uses to scroll text and preview in step. Saving renders without it.
 */
export default defineEventHandler(async (event) => {
  const bodyMd = readLegalMarkdown(await readBody(event))
  return {
    html: renderLegalMarkdown(bodyMd, { sourceLines: true }),
    placeholders: findPlaceholders(bodyMd),
  }
})
