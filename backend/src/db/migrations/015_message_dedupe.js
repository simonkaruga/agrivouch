// Providers retry webhooks: an inbound message id is stored once per channel.
export async function up(client) {
  await client.query(`CREATE UNIQUE INDEX IF NOT EXISTS idx_messages_inbound_provider
    ON messages (channel, provider_id) WHERE direction = 'in' AND provider_id IS NOT NULL`);
}
