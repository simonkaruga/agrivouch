import { encrypt } from '../../lib/crypto.js';

export async function up(client) {
  await client.query(`
    CREATE TABLE IF NOT EXISTS refresh_tokens (
      id          UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
      user_id     UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      family_id   UUID NOT NULL,
      token_hash  TEXT NOT NULL UNIQUE,
      expires_at  TIMESTAMPTZ NOT NULL,
      revoked_at  TIMESTAMPTZ,
      created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`);
  await client.query(`CREATE INDEX IF NOT EXISTS idx_refresh_tokens_family ON refresh_tokens(family_id)`);
  await client.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS pin_hash TEXT`);
  await client.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS failed_attempts INT NOT NULL DEFAULT 0`);
  await client.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS locked_until TIMESTAMPTZ`);
  await client.query(`ALTER TABLE farmers ADD COLUMN IF NOT EXISTS national_id_enc TEXT`);

  const { rows } = await client.query(`SELECT id, national_id FROM farmers WHERE national_id IS NOT NULL`);
  for (const r of rows) {
    await client.query(`UPDATE farmers SET national_id_enc=$1, national_id=NULL WHERE id=$2`, [encrypt(r.national_id), r.id]);
  }
}
