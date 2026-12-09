import { toV2 } from '../../compliance/rulesV2.js';

export async function up(client) {
  await client.query(`ALTER TABLE rule_packs
    ADD COLUMN IF NOT EXISTS verification_status TEXT NOT NULL DEFAULT 'unverified'
      CHECK (verification_status IN ('unverified','verified')),
    ADD COLUMN IF NOT EXISTS verified_by UUID REFERENCES users(id),
    ADD COLUMN IF NOT EXISTS verified_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS source_url TEXT`);

  const { rows } = await client.query('SELECT id, effective_from::text AS effective_from, rules FROM rule_packs');
  for (const r of rows) {
    const status = r.rules?.verification_status === 'verified' ? 'verified' : 'unverified';
    await client.query('UPDATE rule_packs SET rules=$1, verification_status=$2 WHERE id=$3',
      [JSON.stringify(toV2(r.rules, r.effective_from)), status, r.id]);
  }

  for (const t of ['crop_cycles', 'lots', 'consignments']) {
    await client.query(`ALTER TABLE ${t} ADD COLUMN IF NOT EXISTS destination_country TEXT
      CHECK (destination_country IS NULL OR destination_country ~ '^[A-Z]{2}$')`);
  }

  await client.query(`CREATE TABLE IF NOT EXISTS pcpb_registrations (
    id                UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    active_ingredient TEXT NOT NULL,
    crop              TEXT NOT NULL,
    registered        BOOLEAN NOT NULL,
    reg_no            TEXT,
    trade_name        TEXT,
    source            TEXT,
    imported_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (active_ingredient, crop, reg_no)
  )`);
  await client.query('CREATE INDEX IF NOT EXISTS idx_pcpb_ai ON pcpb_registrations(active_ingredient)');
}
