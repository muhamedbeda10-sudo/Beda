-- ============================================================================
-- 0102 — Planning → Finish plan reads the order lines by the ERP's planned
-- finish or planned start over a span of days (and the assistant filters
-- ai.order_lines on the same two days): an index on each, so a span is read
-- by its days and not by the whole order sheet.
-- ============================================================================

CREATE INDEX IF NOT EXISTS production_orders_planned_finish_idx ON production_orders (planned_finish) WHERE deleted_at IS NULL AND planned_finish IS NOT NULL;
CREATE INDEX IF NOT EXISTS production_orders_planned_start_idx ON production_orders (planned_start) WHERE deleted_at IS NULL AND planned_start IS NOT NULL;
