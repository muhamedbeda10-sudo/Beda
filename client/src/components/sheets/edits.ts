// ============================================================================
// Forms: changing a form before it is printed. The cells that hold values
// can be changed; the form's own words cannot. A change is laid over the
// drawn pages, so the records, and every other print of them, stay as they
// are. A value is known by its page and its name, and in a list by the item its
// row is of: a change stays with its value when pages or items are added.
// ============================================================================

import { cellId, cellText, type GPage } from '@qc/shared/formPages'
import type { FormAssistField, FormEdit } from '@qc/shared/issuedForms'
import { fitInPage } from './grid'

/** A value of the form, and what it is known by whatever else is on the sheet. */
export interface SheetField extends FormAssistField {
  anchor: string
}
export interface SheetEdit extends FormEdit {
  anchor: string
}
/** The changes as they are sent. */
export const plainEdits = (edits: SheetEdit[]): FormEdit[] => edits.map(({ cell, name, from, to, by }) => ({ cell, name, from, to, by }))

/** The cells of the pages that can be changed, named, as they read now. A name the form prints twice (its two rows "H") is told apart by its turn. */
export function formFields(pages: GPage[]): SheetField[] {
  const seen = new Map<string, number>()
  const turnOf = (name: string) => {
    const turn = (seen.get(name) ?? 0) + 1
    seen.set(name, turn)
    return turn > 1 ? `${name} (${turn})` : name
  }
  return pages.flatMap((page, i) => page.cells.flatMap((c) => {
    if (c.name === undefined) return []
    const name = turnOf(`${page.name} · ${c.name}`)
    // The first page is “(1)” only once there is a second.
    const first = page.name.replace(/ \(1\)$/, '')
    // Without the row's number: "Item 3 · Qty" is the quantity of the item, on whatever row and page it stands.
    const anchor = turnOf(JSON.stringify(c.of === undefined ? [page.of ?? '', first, c.name] : [page.of ?? '', page.name.replace(/ \(\d+\)$/, ''), c.of, c.name.replace(/ \d+/, '')]))
    return [{ cell: cellId(i, c), name, value: cellText(c), anchor }]
  }))
}

/**
 * The changes as they stand on these pages: `live`, at the cells where their values are now; `lost`, of a value the
 * records have changed since; `away`, of a page or an item that is not on this sheet. The last two are said, never silent.
 */
export function placeEdits(pages: GPage[], edits: SheetEdit[]): { live: SheetEdit[]; lost: SheetEdit[]; away: SheetEdit[] } {
  const now = new Map((edits.length ? formFields(pages) : []).map((f) => [f.anchor, f]))
  const placed = { live: [] as SheetEdit[], lost: [] as SheetEdit[], away: [] as SheetEdit[] }
  for (const e of edits) {
    const f = now.get(e.anchor)
    if (!f) placed.away.push(e)
    else if (f.value !== e.from) placed.lost.push(e)
    else placed.live.push({ ...e, cell: f.cell, name: f.name })
  }
  return placed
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
export function changed(edits: SheetEdit[], edit: SheetEdit): SheetEdit[] {
  const others = edits.filter((e) => e.anchor !== edit.anchor)
  return edit.to === edit.from ? others : [...others, edit]
}
