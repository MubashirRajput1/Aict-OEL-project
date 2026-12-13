const fs = require('fs');
const path = require('path');
const { db } = require('./index');

const migrationsDir = path.join(__dirname, 'migrations');

db.exec(`
  CREATE TABLE IF NOT EXISTS schema_migrations (
    version TEXT PRIMARY KEY,
    applied_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  )
`);

const applied = new Set(
  db.prepare('SELECT version FROM schema_migrations').all().map((row) => row.version)
);

const files = fs
  .readdirSync(migrationsDir)
  .filter((file) => file.endsWith('.sql'))
  .sort();

const insertMigration = db.prepare(
  'INSERT INTO schema_migrations (version) VALUES (?)'
);

for (const file of files) {
  const version = path.basename(file, '.sql');
  if (applied.has(version)) continue;

  const sql = fs.readFileSync(path.join(migrationsDir, file), 'utf8');
  const migrate = db.transaction(() => {
    db.exec(sql);
    insertMigration.run(version);
  });

  migrate();
  console.log(`Applied migration ${version}`);
}

console.log('Database migrations are up to date.');
