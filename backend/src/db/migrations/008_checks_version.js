export async function up(client) {
  await client.query(`ALTER TABLE compliance_checks
    ADD COLUMN IF NOT EXISTS rule_pack_version TEXT,
    ADD COLUMN IF NOT EXISTS verdict TEXT CHECK (verdict IN ('green','amber','red')),
    ADD COLUMN IF NOT EXISTS verified BOOLEAN`);
}
