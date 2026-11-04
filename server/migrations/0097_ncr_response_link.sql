-- §29 — an NCR answered through a link, as a supplier answers its
-- pre-assessment (0093): the person responsible for it, who may have no
-- account, opens the NCR by a link and writes the correction and the
-- corrective action; the NCR keeps only the link's fingerprint (sha256 of its
-- token), how long it is open, when it was opened and answered, and to whom it
-- was sent. A new link replaces the old one; an answered link reads only.
ALTER TABLE quality_records
  ADD COLUMN response_token_hash text UNIQUE,
  ADD COLUMN response_expires_at timestamptz,
  ADD COLUMN response_recipient text NOT NULL DEFAULT '' CHECK (length(response_recipient) <= 200),
  ADD COLUMN response_sent_by_id uuid REFERENCES users (id),
  ADD COLUMN response_opened_at timestamptz,
  ADD COLUMN response_submitted_at timestamptz,
  ADD COLUMN response_submitted_by text NOT NULL DEFAULT '' CHECK (length(response_submitted_by) <= 200);
CREATE INDEX quality_records_response_sent_by_idx ON quality_records (response_sent_by_id) WHERE response_sent_by_id IS NOT NULL;

-- The bell: an NCR was answered through its link.
ALTER TABLE user_notifications DROP CONSTRAINT user_notifications_kind;
ALTER TABLE user_notifications ADD CONSTRAINT user_notifications_kind CHECK (kind IN (
  'automation-case', 'automation-digest', 'automation-report', 'automation-stopped',
  'follow-up-assigned', 'follow-up-overdue', 'follow-up-updated',
  'task-assigned', 'task-updated', 'task-done', 'task-reopened',
  'ai-answer', 'report-shared', 'planning-alert', 'receiving', 'supplier', 'ncr'));
