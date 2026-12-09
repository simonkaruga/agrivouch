// Why a refresh token was revoked: 'rotated' tokens get a short grace window so two
// browser tabs refreshing at once do not trip reuse detection and log the user out.
export async function up(client) {
  await client.query(`ALTER TABLE refresh_tokens ADD COLUMN IF NOT EXISTS revoked_reason TEXT`);
}
