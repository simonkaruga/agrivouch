// Field app records: pest scouting observations (client-generated ids for offline sync) and photos
// stored by content hash per organisation.
export async function up(client) {
  await client.query(`
    CREATE TABLE IF NOT EXISTS scouting_records (
      id            UUID PRIMARY KEY,
      crop_cycle_id UUID NOT NULL REFERENCES crop_cycles(id),
      pest_name     TEXT NOT NULL,
      severity      TEXT NOT NULL CHECK (severity IN ('low','medium','high')),
      notes         TEXT,
      observed_at   TIMESTAMPTZ NOT NULL,
      geo_lat       NUMERIC(9,6),
      geo_lng       NUMERIC(9,6),
      photo_url     TEXT,
      recorded_by   UUID REFERENCES users(id),
      synced_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`);
  await client.query('CREATE INDEX IF NOT EXISTS idx_scouting_cycle ON scouting_records (crop_cycle_id, observed_at DESC)');
  await client.query(`
    CREATE TABLE IF NOT EXISTS photos (
      org_id     UUID NOT NULL REFERENCES organisations(id),
      sha256     TEXT NOT NULL CHECK (sha256 ~ '^[0-9a-f]{64}$'),
      bytes      INTEGER NOT NULL,
      mime       TEXT NOT NULL,
      created_by UUID REFERENCES users(id),
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      PRIMARY KEY (org_id, sha256)
    )`);
}
