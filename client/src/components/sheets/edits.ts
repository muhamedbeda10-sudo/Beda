// ============================================================================
// Forms: changing a form before it is printed. The cells that hold values
// can be changed; the form's own words cannot. A change is laid over the
// drawn pages, so the records, and every other print of them, stay as they
// are. A cell is known by its place, and named in the form's words.
// ============================================================================

import { cellId, cellText, type GPage } from '@qc/shared/formPages'
import type { FormAssistField, FormEdit } from '@qc/shared/issuedForms'
import { fitInPage } from './grid'

/** The cells of the pages that can be changed, named, as they read now. A name the form prints twice (its two rows "H") is told apart by its turn. */
export function formFields(pages: GPage[]): FormAssistField[] {
  const seen = new Map<string, number>()
  return pages.flatMap((page, i) => page.cells.flatMap((c) => {
    if (c.name === undefined) return []
    const name = pages.length > 1 ? `${page.name} · ${c.name}` : c.name
    const turn = (seen.get(name) ?? 0) + 1
    seen.set(name, turn)
    return [{ cell: cellId(i, c), name: turn > 1 ? `${name} (${turn})` : name, value: cellText(c) }]
  }))
}

/** The changes that still hold. A cell that no longer reads as it did when it was changed shows its record again, and its change is lost: said, never silent. */
export function liveEdits(pages: GPage[], edits: FormEdit[]): { live: FormEdit[]; lost: FormEdit[] } {
  const now = new Map(formFields(pages).map((f) => [f.cell, f]))
  const holds = (e: FormEdit) => now.get(e.cell)?.value === e.from && now.get(e.cell)?.name === e.name
  return { live: edits.filter(holds), lost: edits.filter((e) => !holds(e)) }
}

/** The pages with the changes laid over them, each text fitted to its cell again. */
export function withEdits(pages: GPage[], edits: Pick<FormEdit, 'cell' | 'to'>[]): GPage[] {
  if (edits.length === 0) return pages
  const to = new Map(edits.map((e) => [e.cell, e.to]))
  return pages.map((page, i) => ({
    ...page,
    cells: page.cells.map((cell) => {
      const text = to.get(cellId(i, cell))
      if (text === undefined || cell.name === undefined) return cell
      const { cut: _cut, full, hole: _hole, ...rest } = cell
      // Red was said of the recorded reading, not of what is written in its place.
      const { color: _color, fill: _fill, ...plain } = rest
      return fitInPage({ ...plain, size: full ?? cell.size, v: `${cell.lead ?? ''}${text}` }, page)
    }),
  }))
}

/** The changes with one more; back to what the record says, it is no change. */
export function changed(edits: FormEdit[], edit: FormEdit): FormEdit[] {
  const others = edits.filter((e) => e.cell !== edit.cell)
  return edit.to === edit.from ? others : [...others, edit]
}
