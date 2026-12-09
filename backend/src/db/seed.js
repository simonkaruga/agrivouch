import bcrypt from 'bcryptjs';
import pool from './pool.js';
import { seedOrg, seedRulePacks, seedReferenceData } from './fixtures.js';

try {
  await seedRulePacks(pool);
  await seedReferenceData(pool);
  const { rows } = await pool.query(`SELECT 1 FROM users WHERE email='admin@agrivouch.com'`);
  if (rows.length) {
    console.log('Demo organisation already seeded');
  } else {
    const fx = await seedOrg(pool, { name: 'Agrivouch Demo Exporter', adminEmail: 'admin@agrivouch.com', password: 'Admin1234!' });
    await pool.query(`UPDATE users SET name='Simon Admin' WHERE id=$1`, [fx.adminId]);
    const foHash = await bcrypt.hash('Field1234!', 10);
    await pool.query(
      `INSERT INTO users (org_id, name, email, phone, password_hash, role)
       VALUES ($1,'Jane Field Officer','jane@agrivouch.com','+254700000001',$2,'field_officer')`,
      [fx.orgId, foHash]
    );
    const platformOrg = (await pool.query(`INSERT INTO organisations (name, type) VALUES ('Agrivouch Platform','agrivouch') RETURNING id`)).rows[0].id;
    const paHash = await bcrypt.hash('Platform1234!', 10);
    await pool.query(
      `INSERT INTO users (org_id, name, email, password_hash, role) VALUES ($1,'Agrivouch Platform Admin','platform@agrivouch.com',$2,'admin')`,
      [platformOrg, paHash]
    );
    console.log('Seed complete');
    console.log('  Platform admin (rule packs, reference data): platform@agrivouch.com / Platform1234!');
    console.log('  Admin: admin@agrivouch.com / Admin1234!');
    console.log('  Field officer: jane@agrivouch.com / Field1234!');
  }
} catch (err) {
  console.error('Seed failed:', err.message);
  process.exitCode = 1;
} finally {
  await pool.end();
}
