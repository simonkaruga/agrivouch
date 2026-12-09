export async function up(client) {
  await client.query(`CREATE TABLE IF NOT EXISTS release_decisions (
    id                UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    org_id            UUID NOT NULL REFERENCES organisations(id),
    lot_id            UUID REFERENCES lots(id) ON DELETE CASCADE,
    consignment_id    UUID REFERENCES consignments(id) ON DELETE CASCADE,
    stage             TEXT NOT NULL CHECK (stage IN ('packing','shipping')),
    decision          TEXT NOT NULL CHECK (decision IN ('RELEASE','HOLD','TEST_FIRST')),
    score             INT CHECK (score BETWEEN 0 AND 100),
    components        JSONB,
    blockers          JSONB,
    rule_pack_version TEXT,
    decided_by        UUID REFERENCES users(id),
    decided_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CHECK (lot_id IS NOT NULL OR consignment_id IS NOT NULL)
  )`);
  await client.query('CREATE INDEX IF NOT EXISTS idx_release_lot ON release_decisions(lot_id, decided_at DESC)');
  await client.query('CREATE INDEX IF NOT EXISTS idx_release_consignment ON release_decisions(consignment_id, decided_at DESC)');
}
