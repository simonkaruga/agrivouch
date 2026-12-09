import supertest from 'supertest';
import jwt from 'jsonwebtoken';
import bcrypt from 'bcryptjs';
import { createApp } from '../../src/app.js';
import pool from '../../src/db/pool.js';

process.env.JWT_SECRET ||= 'test-secret';

let app;
export function request() {
  app ||= createApp();
  return supertest(app);
}

let n = 0;
export async function createOrg(name = `Org ${++n}`, type = 'exporter') {
  const { rows } = await pool.query(`INSERT INTO organisations (name, type) VALUES ($1,$2) RETURNING id`, [name, type]);
  return rows[0].id;
}

export async function loginAs(role = 'admin', orgId) {
  orgId ||= await createOrg();
  const email = `${role}.${Date.now()}.${++n}@test.local`;
  const hash = await bcrypt.hash('Password1!', 4);
  const { rows } = await pool.query(
    `INSERT INTO users (org_id, name, email, password_hash, role) VALUES ($1,$2,$3,$4,$5) RETURNING id, name, email, role, org_id`,
    [orgId, `Test ${role}`, email, hash, role]
  );
  const user = rows[0];
  const token = jwt.sign({ id: user.id, org_id: orgId, role }, process.env.JWT_SECRET, { expiresIn: '1h' });
  return { token, user, orgId, email, password: 'Password1!' };
}
