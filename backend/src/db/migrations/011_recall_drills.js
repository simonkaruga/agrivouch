export async function up(client) {
  await client.query(`CREATE TABLE IF NOT EXISTS recall_drills (
    id           UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    org_id       UUID NOT NULL REFERENCES organisations(id),
    lot_id       UUID NOT NULL REFERENCES lots(id) ON DELETE CASCADE,
    started_at   TIMESTAMPTZ NOT NULL,
    completed_at TIMESTAMPTZ,
    elapsed_ms   INT,
    farms_found  INT,
    result       JSONB,
    run_by       UUID REFERENCES users(id)
  )`);
  await client.query('CREATE INDEX IF NOT EXISTS idx_recall_drills_org ON recall_drills(org_id, started_at DESC)');
  // incidents.root_cause stays free text for people; the machine trace goes in its own column.
  await client.query('ALTER TABLE incidents ADD COLUMN IF NOT EXISTS root_cause_trace JSONB');
}
