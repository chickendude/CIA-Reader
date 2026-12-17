// Local and production launchers run this from the repository root.
// The ORM migrator only needs the SQL files and the database driver.
//
// DATABASE_URL is required. The migration files live in
// apps/web/drizzle/ inside the runtime image (copied from the build
// stage by Dockerfile.prod).

import postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';
import { migrate } from 'drizzle-orm/postgres-js/migrator';

const DATABASE_URL = process.env.DATABASE_URL;
if (!DATABASE_URL) {
  console.error('DATABASE_URL is required to run migrations.');
  process.exit(1);
}

const client = postgres(DATABASE_URL, {
  max: 1,
  onnotice(notice) {
    // Drizzle checks for its schema and tracking table on every start.
    if (notice.severity === 'NOTICE' && ['42P06', '42P07'].includes(notice.code)) return;
    console.warn(notice.message);
  },
});
const db = drizzle(client);

console.log('Checking for pending database migrations...');
try {
  await migrate(db, { migrationsFolder: 'apps/web/drizzle' });
  console.log('Database migrations are up to date.');
} finally {
  await client.end();
}
