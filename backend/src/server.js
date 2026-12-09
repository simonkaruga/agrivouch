import 'dotenv/config';
import { createServer } from 'http';
import { createApp } from './app.js';
import pool from './db/pool.js';

const PORT = process.env.PORT || 4000;
const server = createServer(createApp()).listen(PORT, () => {
  console.log(`Agrivouch API running on http://localhost:${PORT}`);
});

function shutdown() {
  server.close(() => pool.end().then(() => process.exit(0)));
}
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
