import { ROLES } from '../../auth/permissions.js';

export async function up(client) {
  await client.query(`ALTER TABLE users DROP CONSTRAINT IF EXISTS users_role_check`);
  const list = ROLES.map(r => `'${r}'`).join(',');
  await client.query(`ALTER TABLE users ADD CONSTRAINT users_role_check CHECK (role IN (${list}))`);
}
