import pg from 'pg';
import dotenv from 'dotenv';
dotenv.config();

const { Pool } = pg;

const isTest = process.env.NODE_ENV === 'test';
const connectionString = isTest
  ? (process.env.TEST_DATABASE_URL || 'postgresql:///agrivouch_test?host=/var/run/postgresql')
  : process.env.DATABASE_URL;

const pool = new Pool(
  connectionString
    ? { connectionString }
    : { database: 'agrivouch', host: '/var/run/postgresql' }
);

pool.on('error', (err) => {
  console.error('Unexpected DB error', err);
});

export default pool;
