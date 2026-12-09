export async function up(client) {
  await client.query(`
    CREATE TABLE IF NOT EXISTS ledger_heads (
      org_id    UUID PRIMARY KEY REFERENCES organisations(id) ON DELETE CASCADE,
      last_seq  BIGINT NOT NULL DEFAULT 0,
      last_hash TEXT NOT NULL DEFAULT 'GENESIS'
    )`);
  await client.query(`
    CREATE TABLE IF NOT EXISTS events (
      id          UUID PRIMARY KEY,
      org_id      UUID NOT NULL REFERENCES organisations(id),
      seq         BIGINT NOT NULL,
      type        TEXT NOT NULL,
      entity      TEXT,
      entity_id   UUID,
      payload     JSONB NOT NULL DEFAULT '{}',
      actor_id    UUID,
      device_id   TEXT,
      captured_at TIMESTAMPTZ NOT NULL,
      received_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      lat         NUMERIC(9,6),
      lng         NUMERIC(9,6),
      corrects    UUID REFERENCES events(id),
      prev_hash   TEXT NOT NULL,
      hash        TEXT NOT NULL,
      signature   TEXT NOT NULL,
      UNIQUE (org_id, seq)
    )`);
  await client.query(`CREATE INDEX IF NOT EXISTS idx_events_entity ON events(org_id, entity, entity_id)`);
  await client.query(`
    CREATE OR REPLACE FUNCTION events_immutable() RETURNS trigger AS $$
    BEGIN
      RAISE EXCEPTION 'events are append-only';
    END;
    $$ LANGUAGE plpgsql`);
  await client.query(`
    CREATE TRIGGER events_no_update_delete BEFORE UPDATE OR DELETE ON events
    FOR EACH ROW EXECUTE FUNCTION events_immutable()`);
}
