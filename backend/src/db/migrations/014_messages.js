// Every SMS, USSD hit and WhatsApp message sent or received, linked to the farmer when known.
export async function up(client) {
  await client.query(`
    CREATE TABLE IF NOT EXISTS messages (
      id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      org_id      UUID NOT NULL REFERENCES organisations(id),
      farmer_id   UUID REFERENCES farmers(id),
      channel     TEXT NOT NULL CHECK (channel IN ('sms','ussd','whatsapp')),
      direction   TEXT NOT NULL CHECK (direction IN ('out','in')),
      to_addr     TEXT,
      from_addr   TEXT,
      body        TEXT,
      template    TEXT,
      status      TEXT NOT NULL CHECK (status IN ('queued','sent','failed','logged','received')),
      provider_id TEXT,
      error       TEXT,
      entity      TEXT,
      entity_id   UUID,
      created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`);
  await client.query('CREATE INDEX IF NOT EXISTS idx_messages_farmer ON messages (farmer_id, created_at DESC)');
  await client.query('CREATE INDEX IF NOT EXISTS idx_messages_org ON messages (org_id, created_at DESC)');
}
