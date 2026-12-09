export async function up(client) {
  await client.query(`CREATE TABLE IF NOT EXISTS nhts_submissions (
    id            UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    org_id        UUID NOT NULL REFERENCES organisations(id),
    period_from   DATE NOT NULL,
    period_to     DATE NOT NULL,
    file_format   TEXT NOT NULL DEFAULT 'json',
    file_sha256   TEXT NOT NULL,
    record_counts JSONB,
    status        TEXT NOT NULL DEFAULT 'generated' CHECK (status IN ('generated','submitted','acknowledged','rejected')),
    reference     TEXT,
    notes         TEXT,
    created_by    UUID REFERENCES users(id),
    created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`);
  await client.query('CREATE INDEX IF NOT EXISTS idx_nhts_org ON nhts_submissions(org_id, created_at DESC)');
}
