// The PostGIS branch of 001 created plots with geometry columns only, but every route reads and
// writes centroid_lat / centroid_lng / boundary_geojson. Give both variants the same columns so the
// app works identically with or without PostGIS; the geometry columns stay for later spatial queries.
export async function up(client) {
  await client.query(`ALTER TABLE plots ADD COLUMN IF NOT EXISTS centroid_lat NUMERIC(10,7)`);
  await client.query(`ALTER TABLE plots ADD COLUMN IF NOT EXISTS centroid_lng NUMERIC(10,7)`);
  await client.query(`ALTER TABLE plots ADD COLUMN IF NOT EXISTS boundary_geojson JSONB`);
}
