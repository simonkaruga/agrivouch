export async function up(client) {
  await client.query(`ALTER TABLE delivery_receipts
    ADD COLUMN IF NOT EXISTS crop_cycle_id UUID REFERENCES crop_cycles(id),
    ADD COLUMN IF NOT EXISTS capacity_flag BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN IF NOT EXISTS capacity_detail JSONB`);
  await client.query('CREATE INDEX IF NOT EXISTS idx_receipts_cycle ON delivery_receipts(crop_cycle_id)');
  await client.query(`ALTER TABLE spot_checks
    ADD COLUMN IF NOT EXISTS reason TEXT,
    ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'completed' CHECK (status IN ('scheduled','completed'))`);
}
