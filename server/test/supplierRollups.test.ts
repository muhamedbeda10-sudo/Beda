import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { TestApp } from './harness'
import { factoryDataSql } from './perf/factoryData'

// §28 — where a supplier stands (its latest pre-assessment, audit and rating,
// its status and counts) and an evaluation's evidence by question (migration
// 0093) are always what its records say, after every kind of change:
// evaluations and ratings added, completed, reopened, deleted, restored and
// moved to another supplier; files added, removed and restored.

let app: TestApp

beforeAll(async () => {
  app = await new TestApp().start()
  await app.resetDatabase()
  await app.db.query(factoryDataSql(2000))
})
afterAll(() => app.stop())

/** Where each supplier stands as its plain definition, and as kept. */
const THEN = `
  SELECT s.id, p.id AS pre, au.id AS audit, r.id AS rating,
         CASE WHEN p.id IS NULL THEN 'not-assessed' WHEN p.status <> 'completed' THEN 'pre-assessment' WHEN NOT p.accepted THEN 'rejected'
              WHEN au.id IS NULL THEN 'awaiting-audit' WHEN au.status <> 'completed' THEN 'audit' WHEN au.accepted THEN 'approved' ELSE 'rejected' END AS status,
         (SELECT count(*)::int FROM supplier_assessments a WHERE a.supplier_id = s.id AND a.deleted_at IS NULL) AS assessments,
         (SELECT count(*)::int FROM supplier_ratings k WHERE k.supplier_id = s.id AND k.deleted_at IS NULL) AS ratings
    FROM suppliers s
    LEFT JOIN LATERAL (SELECT id, status, accepted FROM supplier_assessments WHERE supplier_id = s.id AND kind = 'pre' AND deleted_at IS NULL ORDER BY created_at DESC, id DESC LIMIT 1) p ON true
    LEFT JOIN LATERAL (SELECT id, status, accepted FROM supplier_assessments WHERE supplier_id = s.id AND kind = 'audit' AND deleted_at IS NULL ORDER BY created_at DESC, id DESC LIMIT 1) au ON true
    LEFT JOIN LATERAL (SELECT id FROM supplier_ratings WHERE supplier_id = s.id AND deleted_at IS NULL ORDER BY rated_on DESC, created_at DESC, id DESC LIMIT 1) r ON true`
const NOW = `SELECT id, pre_assessment_id AS pre, audit_id AS audit, rating_id AS rating, status, assessments, ratings FROM suppliers`
const FILES_THEN = `SELECT a.id, COALESCE((SELECT jsonb_object_agg(q, n) FROM (SELECT question_id AS q, count(*)::int AS n FROM supplier_files
    WHERE assessment_id = a.id AND deleted_at IS NULL GROUP BY question_id) x), '{}'::jsonb)::text AS evidence,
  (SELECT count(*)::int FROM supplier_files WHERE assessment_id = a.id AND deleted_at IS NULL) AS files FROM supplier_assessments a`
const FILES_NOW = `SELECT id, evidence::text AS evidence, files FROM supplier_assessments`

async function same(): Promise<void> {
  for (const [a, b] of [[THEN, NOW], [NOW, THEN], [FILES_THEN, FILES_NOW], [FILES_NOW, FILES_THEN]]) {
    const { rows } = await app.db.query<{ n: number }>(`SELECT count(*)::int AS n FROM ((${a}) EXCEPT ALL (${b})) d`)
    expect(rows[0].n).toBe(0)
  }
}
const one = async (sql: string) => (await app.db.query<{ n: number }>(sql)).rows[0].n

describe('§28 a supplier stands where its evaluations put it', () => {
  it('after the record is made', async () => {
    expect(await one(`SELECT count(*)::int AS n FROM suppliers WHERE status = 'approved' AND ratings = 3`)).toBeGreaterThan(20)
    expect(await one(`SELECT count(*)::int AS n FROM supplier_assessments WHERE files = 10`)).toBeGreaterThan(20)
    await same()
  })

  it('after evaluations are started, completed, reopened, deleted, restored and moved', async () => {
    const add = (kind: string, status: string) => app.db.query(`INSERT INTO supplier_assessments (supplier_id, kind, form, status, score, grade, accepted, completed_at,
        submission_id, request_hash, created_by_id, created_by_name, updated_by_id, updated_by_name)
      SELECT s.id, '${kind}', 'F', '${status}', ${status === 'completed' ? `0.5, 'C', false, now()` : 'NULL, NULL, NULL, NULL'},
             gen_random_uuid(), 'x', s.created_by_id, s.created_by_name, s.created_by_id, s.created_by_name
        FROM suppliers s WHERE NOT EXISTS (SELECT 1 FROM supplier_assessments a WHERE a.supplier_id = s.id AND a.kind = '${kind}' AND a.status <> 'completed' AND a.deleted_at IS NULL)
       ORDER BY s.id LIMIT 6`)
    await add('pre', 'open')
    await same()
    await add('audit', 'completed')
    await same()
    await app.db.query(`UPDATE supplier_assessments SET status = 'completed', score = 0.9, grade = 'A', accepted = true, completed_at = now() WHERE status = 'open'`)
    await same()
    await app.db.query(`UPDATE supplier_assessments SET status = 'submitted', score = NULL, grade = NULL, accepted = NULL, completed_at = NULL
      WHERE id IN (SELECT DISTINCT ON (a.supplier_id) a.id FROM supplier_assessments a WHERE a.kind = 'pre' AND a.deleted_at IS NULL
        -- One per supplier, and none whose supplier has one open already: a supplier has one open evaluation of a kind at a time
        -- (supplier_assessments_open_idx); picking by random id alone put two of one supplier here now and then.
        AND NOT EXISTS (SELECT 1 FROM supplier_assessments o WHERE o.supplier_id = a.supplier_id AND o.kind = 'pre' AND o.status <> 'completed' AND o.deleted_at IS NULL)
        ORDER BY a.supplier_id, a.id LIMIT 3)`)
    await same()
    await app.db.query(`UPDATE supplier_assessments SET deleted_at = now() WHERE id IN (SELECT id FROM supplier_assessments ORDER BY created_at DESC, id LIMIT 9)`)
    await same()
    await app.db.query(`UPDATE supplier_assessments SET deleted_at = NULL WHERE id IN (SELECT id FROM supplier_assessments WHERE deleted_at IS NOT NULL ORDER BY id LIMIT 4)`)
    await same()
    await app.db.query(`UPDATE supplier_assessments SET supplier_id = (SELECT id FROM suppliers ORDER BY id DESC LIMIT 1)
      WHERE id IN (SELECT id FROM supplier_assessments WHERE kind = 'audit' AND status = 'completed' ORDER BY created_at, id LIMIT 3)`)
    await same()
  })

  it('after ratings are added, corrected, deleted and restored', async () => {
    await app.db.query(`INSERT INTO supplier_ratings (supplier_id, period, rated_on, quality, score, grade, submission_id, request_hash, created_by_id, created_by_name, updated_by_id, updated_by_name)
      SELECT id, '2030', date '2030-12-31', 50, 50, 'C', gen_random_uuid(), 'x', created_by_id, created_by_name, created_by_id, created_by_name FROM suppliers ORDER BY id LIMIT 5`)
    await same()
    await app.db.query(`UPDATE supplier_ratings SET rated_on = date '2031-01-01' WHERE id IN (SELECT id FROM supplier_ratings ORDER BY id LIMIT 10)`)
    await same()
    await app.db.query(`UPDATE supplier_ratings SET deleted_at = now() WHERE period = '2030'`)
    await same()
    await app.db.query(`UPDATE supplier_ratings SET deleted_at = NULL WHERE id IN (SELECT id FROM supplier_ratings WHERE deleted_at IS NOT NULL ORDER BY id LIMIT 2)`)
    await same()
  })

  it('after evidence is added, removed, restored and moved', async () => {
    await app.db.query(`INSERT INTO supplier_files (id, supplier_id, assessment_id, question_id, storage_key, driver, file_name, content_type, byte_size, sha256, via, uploaded_by_name)
      SELECT gen_random_uuid(), supplier_id, id, 'p2.15', 'documents/suppliers/r-' || id || '.pdf', 'local', 'Policy.pdf', 'application/pdf', 10, 'x', 'portal', 'r'
        FROM supplier_assessments WHERE kind = 'pre' ORDER BY id LIMIT 7`)
    await same()
    await app.db.query(`UPDATE supplier_files SET deleted_at = now() WHERE id IN (SELECT id FROM supplier_files ORDER BY id LIMIT 25)`)
    await same()
    await app.db.query(`UPDATE supplier_files SET deleted_at = NULL WHERE id IN (SELECT id FROM supplier_files WHERE deleted_at IS NOT NULL ORDER BY id LIMIT 5)`)
    await same()
    await app.db.query(`UPDATE supplier_files SET assessment_id = (SELECT id FROM supplier_assessments ORDER BY id DESC LIMIT 1), question_id = '3.1'
      WHERE id IN (SELECT id FROM supplier_files WHERE deleted_at IS NULL ORDER BY id DESC LIMIT 6)`)
    await same()
  })

  it('refuses to forget a supplier, an evaluation, a file or a rating for good', async () => {
    for (const t of ['suppliers', 'supplier_assessments', 'supplier_files', 'supplier_ratings']) {
      await expect(app.db.query(`DELETE FROM ${t} WHERE id IN (SELECT id FROM ${t} LIMIT 1)`)).rejects.toThrow()
    }
    await same()
  })
})
