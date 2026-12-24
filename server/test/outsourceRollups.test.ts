import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { TestApp } from './harness'
import { factoryDataSql } from './perf/factoryData'

// §31 — the figures kept on an outsource visit (its files), an item (its
// visits) and a project (its items and visits) by migrations 0104 and 0112 are always
// what the rows below them say, after every kind of change: rows added,
// corrected, soft deleted, restored and moved, and a parent deleted itself.

let app: TestApp

beforeAll(async () => {
  app = await new TestApp().start()
  await app.resetDatabase()
  await app.db.query(factoryDataSql(1500))
})
afterAll(() => app.stop())

/** The stages in the order the work goes through them. */
const STAGES = ['manufacturing', 'sand-blasting', 'painting', 'galvanization']
/** An item's live visits. */
const OF_ITEM = `SELECT * FROM outsource_inspections i WHERE i.item_id = t.id AND i.deleted_at IS NULL`
/** The stage whose accepted pieces count: the project's last, or the item's last inspected when the project names none. */
const FINAL = `COALESCE(${[...STAGES].reverse().map((x) => `CASE WHEN '${x}' = ANY (p.processes) THEN '${x}' END`).join(', ')},
  ${[...STAGES].reverse().map((x) => `(SELECT '${x}' FROM (${OF_ITEM}) v WHERE v.process = '${x}' LIMIT 1)`).join(', ')})`

/** Each figure as its plain definition, and as kept. */
const PAIRS: [string, string][] = [
  [
    `SELECT i.id, count(f.id)::int AS n FROM outsource_inspections i LEFT JOIN outsource_files f ON f.inspection_id = i.id AND f.deleted_at IS NULL GROUP BY i.id`,
    `SELECT id, files AS n FROM outsource_inspections`,
  ],
  [
    `SELECT t.id, (SELECT count(*)::int FROM (${OF_ITEM}) v) AS inspections,
            GREATEST(${STAGES.map((x) => `(SELECT COALESCE(sum(v.qty_inspected), 0) FROM (${OF_ITEM}) v WHERE v.process = '${x}')`).join(', ')})::bigint AS inspected,
            (SELECT COALESCE(sum(v.qty_accepted), 0)::bigint FROM (${OF_ITEM}) v WHERE v.process = ${FINAL}) AS accepted,
            (SELECT COALESCE(sum(v.qty_rejected), 0)::bigint FROM (${OF_ITEM}) v) AS rejected, (SELECT COALESCE(sum(v.qty_hold), 0)::bigint FROM (${OF_ITEM}) v) AS hold,
            (SELECT COALESCE(sum(v.qty_concession), 0)::bigint FROM (${OF_ITEM}) v WHERE v.process = ${FINAL}) AS concession,
            (SELECT max(v.inspected_on) FROM (${OF_ITEM}) v) AS last_on,
            (SELECT l.process FROM outsource_inspections l WHERE l.item_id = t.id AND l.deleted_at IS NULL ORDER BY l.inspected_on DESC, l.created_at DESC, l.id DESC LIMIT 1) AS last_process
       FROM outsource_items t JOIN outsource_projects p ON p.id = t.project_id`,
    `SELECT id, inspections, qty_inspected, qty_accepted, qty_rejected, qty_hold, qty_concession, last_inspected_on, last_process FROM outsource_items`,
  ],
  [
    `SELECT p.id, (SELECT count(*)::int FROM outsource_items t WHERE t.project_id = p.id AND t.deleted_at IS NULL) AS items,
            (SELECT count(*)::int FROM outsource_items t WHERE t.project_id = p.id AND t.deleted_at IS NULL AND t.status = 'open') AS open,
            (SELECT count(*)::int FROM outsource_items t WHERE t.project_id = p.id AND t.deleted_at IS NULL AND t.status = 'hold') AS hold,
            (SELECT count(*)::int FROM outsource_items t WHERE t.project_id = p.id AND t.deleted_at IS NULL AND t.status = 'closed') AS closed,
            COALESCE(sum(t.inspections), 0)::int, COALESCE(sum(t.qty_inspected), 0)::bigint, COALESCE(sum(t.qty_accepted), 0)::bigint, COALESCE(sum(t.qty_rejected), 0)::bigint,
            COALESCE(sum(t.qty_hold), 0)::bigint, COALESCE(sum(t.qty_concession), 0)::bigint, max(t.last_inspected_on)
       FROM outsource_projects p LEFT JOIN outsource_items t ON t.project_id = p.id AND t.deleted_at IS NULL GROUP BY p.id`,
    `SELECT id, items, items_open, items_hold, items_closed, inspections, qty_inspected, qty_accepted, qty_rejected, qty_hold, qty_concession, last_inspected_on FROM outsource_projects`,
  ],
]

async function same(): Promise<void> {
  for (const [plain, kept] of PAIRS) {
    for (const [a, b] of [[plain, kept], [kept, plain]]) {
      const { rows } = await app.db.query<{ n: number }>(`SELECT count(*)::int AS n FROM ((${a}) EXCEPT ALL (${b})) d`)
      expect(rows[0].n, `${a}\n  EXCEPT\n${b}`).toBe(0)
    }
  }
}

describe('§31 an outsource project’s and item’s figures are their rows’', () => {
  it('after the record is made', async () => {
    expect((await app.db.query<{ n: number }>('SELECT count(*)::int AS n FROM outsource_items WHERE inspections = 3 AND qty_inspected = 20')).rows[0].n).toBeGreaterThan(100)
    await same()
  })

  it('after visits are added, corrected, deleted, restored and moved to another item', async () => {
    await app.db.query(`INSERT INTO outsource_inspections (item_id, project_id, inspected_on, process, qty_inspected, qty_accepted, qty_rejected, created_by_id, created_by_name)
      SELECT id, project_id, current_date, 'painting', 5, 3, 2, created_by_id, created_by_name FROM outsource_items ORDER BY id LIMIT 6`)
    await same()
    await app.db.query(`UPDATE outsource_inspections SET qty_inspected = 30, qty_accepted = 20, qty_rejected = 10, qty_hold = 0, qty_concession = 0, concession_by = '',
      inspected_on = inspected_on + 400 WHERE id IN (SELECT id FROM outsource_inspections ORDER BY id LIMIT 10)`)
    await same()
    await app.db.query(`UPDATE outsource_inspections SET deleted_at = now() WHERE id IN (SELECT id FROM outsource_inspections ORDER BY id DESC LIMIT 12)`)
    await same()
    await app.db.query(`UPDATE outsource_inspections SET deleted_at = NULL WHERE id IN (SELECT id FROM outsource_inspections WHERE deleted_at IS NOT NULL ORDER BY id LIMIT 5)`)
    await same()
    // Moved to an item of another project: both items and both projects are worked out again.
    await app.db.query(`UPDATE outsource_inspections i SET item_id = t.id, project_id = t.project_id
      FROM (SELECT id, project_id FROM outsource_items ORDER BY id DESC LIMIT 1) t WHERE i.id IN (SELECT id FROM outsource_inspections ORDER BY id LIMIT 3)`)
    await same()
  })

  it('after items change status, are deleted, restored and moved, and a project is deleted', async () => {
    await app.db.query(`UPDATE outsource_items SET status = CASE status WHEN 'open' THEN 'hold' WHEN 'hold' THEN 'closed' ELSE 'open' END WHERE id IN (SELECT id FROM outsource_items ORDER BY id LIMIT 20)`)
    await same()
    await app.db.query(`UPDATE outsource_items SET deleted_at = now() WHERE id IN (SELECT id FROM outsource_items ORDER BY id DESC LIMIT 8)`)
    await same()
    await app.db.query(`UPDATE outsource_items SET deleted_at = NULL WHERE id IN (SELECT id FROM outsource_items WHERE deleted_at IS NOT NULL ORDER BY id LIMIT 3)`)
    await same()
    // To a project whose last stage is another one: counted by its stages at once.
    await app.db.query(`UPDATE outsource_projects SET processes = ARRAY['manufacturing'] WHERE id = (SELECT id FROM outsource_projects ORDER BY id LIMIT 1)`)
    await app.db.query(`UPDATE outsource_items SET project_id = (SELECT id FROM outsource_projects ORDER BY id LIMIT 1) WHERE id IN (SELECT id FROM outsource_items ORDER BY id DESC LIMIT 2)`)
    await same()
    await app.db.query(`UPDATE outsource_inspections i SET project_id = t.project_id FROM outsource_items t WHERE t.id = i.item_id AND i.project_id <> t.project_id`)
    await same()
    await app.db.query(`UPDATE outsource_projects SET deleted_at = now() WHERE id IN (SELECT id FROM outsource_projects ORDER BY id DESC LIMIT 1)`)
    await same()
  })

  it('after a project’s stages change, or it has none', async () => {
    await app.db.query(`UPDATE outsource_projects SET processes = CASE WHEN id < (SELECT id FROM outsource_projects ORDER BY id OFFSET 4 LIMIT 1) THEN '{}' ELSE ARRAY['sand-blasting', 'manufacturing'] END`)
    await same()
    await app.db.query(`UPDATE outsource_projects SET processes = ARRAY['painting', 'manufacturing'], updated_at = now()`)
    await same()
  })

  it('after files are added, removed and restored', async () => {
    await app.db.query(`INSERT INTO outsource_files (id, inspection_id, storage_key, driver, file_name, content_type, byte_size, sha256, uploaded_by_id, uploaded_by_name)
      SELECT gen_random_uuid(), id, 'documents/outsource/t-' || id || '.pdf', 'local', 'a.pdf', 'application/pdf', 10, 'x', created_by_id, created_by_name
        FROM outsource_inspections ORDER BY id LIMIT 7`)
    await same()
    await app.db.query(`UPDATE outsource_files SET deleted_at = now() WHERE id IN (SELECT id FROM outsource_files ORDER BY id LIMIT 9)`)
    await same()
    await app.db.query(`UPDATE outsource_files SET deleted_at = NULL WHERE id IN (SELECT id FROM outsource_files WHERE deleted_at IS NOT NULL ORDER BY id LIMIT 4)`)
    await same()
  })
})
