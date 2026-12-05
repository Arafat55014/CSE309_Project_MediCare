const fs = require('node:fs');
const path = require('node:path');
const { loadProjectEnv } = require('./env');
const { createStorage } = require('./storage');

loadProjectEnv();
const file = path.resolve(process.env.DATA_FILE || path.join(__dirname, 'data.json'));

async function migrate() {
    if (!fs.existsSync(file)) {
        throw new Error(`Local database file not found: ${file}`);
    }
    const storage = createStorage({ env: process.env, localFile: file });
    if (storage.mode !== 'supabase') {
        throw new Error('Set DATABASE_PROVIDER=supabase before running this migration.');
    }
    const existing = await storage.read();
    if (existing !== null) {
        throw new Error('Supabase already contains Medicare state; refusing to overwrite it.');
    }

    const state = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (!state || typeof state !== 'object' || !Array.isArray(state.users) || !Array.isArray(state.visits)) {
        throw new Error('The local database file does not have the expected Medicare state format.');
    }
    await storage.save(state);
    console.log(`Migrated ${state.users.length} accounts and ${state.visits.length} visits to Supabase.`);
}

migrate().catch(error => {
    console.error('Supabase migration failed:', error.message);
    process.exitCode = 1;
});
