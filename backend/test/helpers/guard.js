// Tests drop the whole public schema. Never let that touch a real database.
export function assertTestDatabase(name) {
  if (!/_test$/.test(name)) {
    throw new Error(`Refusing to reset database "${name}": tests only run against a *_test database. Run them with NODE_ENV=test (npm test).`);
  }
}

export async function guardPool(pool) {
  const { rows: [{ db }] } = await pool.query('SELECT current_database() AS db');
  assertTestDatabase(db);
}
