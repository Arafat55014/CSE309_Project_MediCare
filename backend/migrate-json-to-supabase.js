const fs = require('node:fs');
const path = require('node:path');
const { loadProjectEnv } = require('./env');
const { createStorage, toRows } = require('./storage');

loadProjectEnv();

const args = new Set(process.argv.slice(2));
const sourceArg = process.argv.slice(2).find(value => value.startsWith('--source='));
const source = sourceArg ? sourceArg.slice('--source='.length) : 'supabase';
const dryRun = args.has('--dry-run');
const localFile = path.resolve(process.env.DATA_FILE || path.join(__dirname, 'data.json'));
const storage = createStorage({ env: process.env, localFile });

if (storage.mode !== 'supabase') {
    throw new Error('Set DATABASE_PROVIDER=supabase before running this migration.');
}
if (!['local', 'supabase'].includes(source)) {
    throw new Error('Choose --source=local or --source=supabase.');
}

async function getLegacySupabasePayload() {
    const url = `${String(process.env.SUPABASE_URL).replace(/\/+$/, '')}/rest/v1/medicare_state_backup?id=eq.true&select=payload`;
    let response;
    try {
        response = await fetch(url, {
            headers: {
                apikey: process.env.SUPABASE_SERVICE_ROLE_KEY,
                Authorization: `Bearer ${process.env.SUPABASE_SERVICE_ROLE_KEY}`,
                Accept: 'application/json'
            },
            signal: AbortSignal.timeout(15000)
        });
    } catch {
        throw new Error('Unable to read the legacy Supabase backup; verify network access and apply the backup SQL first.');
    }
    if (!response.ok) {
        throw new Error(`Could not read medicare_state_backup (HTTP ${response.status}). Execute migrations/001_backup_legacy_state.sql in Supabase first.`);
    }
    const rows = await response.json();
    if (!Array.isArray(rows) || rows.length !== 1) {
        throw new Error('Expected exactly one backed-up Medicare state row in medicare_state_backup.');
    }
    return rows[0].payload;
}

function validateState(state) {
    if (!state || typeof state !== 'object' || Array.isArray(state)) {
        throw new Error('The migration source must be a JSON object.');
    }
    if (!Array.isArray(state.users) || !Array.isArray(state.visits)) {
        throw new Error('The migration source must contain users and visits arrays.');
    }
    const rows = toRows(state);
    for (const [table, records] of Object.entries(rows)) {
        const keys = new Set();
        for (const row of records) {
            if (Object.values(row).some(value => value === undefined)) {
                throw new Error(`The migration contains an incomplete record in ${table}.`);
            }
            const key = row.id ?? row.user_id ?? row.token ?? row.unique_id ?? row.patient_id ?? row.doctor_id;
            if (key !== undefined && keys.has(String(key))) {
                throw new Error(`Duplicate identifier found in ${table}.`);
            }
            if (key !== undefined) keys.add(String(key));
        }
    }
    return rows;
}

async function migrate() {
    const state = source === 'local'
        ? JSON.parse(fs.readFileSync(localFile, 'utf8'))
        : await getLegacySupabasePayload();
    const expectedRows = validateState(state);
    await storage.read();
    storage.validateMerge(state);
    const counts = Object.fromEntries(Object.entries(expectedRows).map(([table, rows]) => [table, rows.length]));
    if (dryRun) {
        console.log('Dry run only; source and existing identifier conflicts were checked, and no database changes were made.');
        console.log(`Validated ${counts.users} users, ${counts.appointments} appointments, ${counts.health_records} health records, ${counts.medicine_reminders} reminders, and ${counts.payment_intents} payment intents.`);
        return;
    }

    if (source === 'local') {
        const backupPath = `${localFile}.backup-${new Date().toISOString().replace(/[:.]/g, '-')}`;
        fs.copyFileSync(localFile, backupPath, fs.constants.COPYFILE_EXCL);
        console.log(`Local source backup created at ${backupPath}`);
    } else {
        console.log('Using the manually created medicare_state_backup table as the legacy backup.');
    }

    await storage.merge(state);
    const migratedState = await storage.read();
    if (!migratedState) {
        throw new Error('Verification failed: relational tables are still empty.');
    }
    const migratedRows = toRows(migratedState);
    for (const [table, records] of Object.entries(expectedRows)) {
        if (migratedRows[table].length < records.length) {
            throw new Error(`Verification failed for ${table}: expected at least ${records.length}, found ${migratedRows[table].length}.`);
        }
    }
    await storage.merge(state);
    console.log(`Migration and count verification succeeded for ${counts.users} users and ${counts.appointments} appointments.`);
    console.log('Keep medicare_state and medicare_state_backup unchanged until you have verified the application data.');
}

migrate().catch(error => {
    console.error('Relational Supabase migration failed:', error.message);
    process.exitCode = 1;
});
