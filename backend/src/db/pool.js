import pg from 'pg';
import dotenv from 'dotenv';
dotenv.config();

const { Pool } = pg;

const pool = new Pool(
  process.env.DATABASE_URL
    ? { connectionString: process.env.DATABASE_URL }
    : { database: 'agrivouch', host: '/var/run/postgresql' }
);

pool.on('error', (err) => {
  console.error('Unexpected DB error', err);
});

export default pool;
