// Public passport codes: 10 base32 characters (A–Z, 2–7) from gen_random_uuid()'s strong randomness,
// so codes cannot be guessed or enumerated. A column default covers every insert path.
export async function up(client) {
  await client.query(`CREATE OR REPLACE FUNCTION gen_passport_code() RETURNS TEXT AS $$
    DECLARE
      alphabet CONSTANT TEXT := 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
      bytes BYTEA := uuid_send(gen_random_uuid());
      out TEXT := '';
    BEGIN
      FOR i IN 0..9 LOOP
        out := out || substr(alphabet, (get_byte(bytes, i) % 32) + 1, 1);
      END LOOP;
      RETURN out;
    END $$ LANGUAGE plpgsql VOLATILE`);
  await client.query('ALTER TABLE lots ADD COLUMN IF NOT EXISTS passport_code TEXT');
  await client.query('UPDATE lots SET passport_code = gen_passport_code() WHERE passport_code IS NULL');
  await client.query('ALTER TABLE lots ALTER COLUMN passport_code SET DEFAULT gen_passport_code()');
  await client.query('ALTER TABLE lots ALTER COLUMN passport_code SET NOT NULL');
  await client.query('CREATE UNIQUE INDEX IF NOT EXISTS idx_lots_passport_code ON lots(passport_code)');
}
