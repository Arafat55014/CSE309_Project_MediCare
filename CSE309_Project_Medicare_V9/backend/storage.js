const fs = require('node:fs');
const path = require('node:path');

function createStorage({ env = process.env, localFile, fetchImpl = globalThis.fetch } = {}) {
    const mode = env.DATABASE_PROVIDER || (env.DATA_FILE ? 'local' : 'supabase');

    if (mode === 'local') {
        if (!localFile) throw new Error('DATA_FILE is required for local storage.');
        return {
            mode,
            async read() {
                if (!fs.existsSync(localFile)) return null;
                return JSON.parse(fs.readFileSync(localFile, 'utf8'));
            },
            async load(initialState) {
                const current = await this.read();
                return current || initialState;
            },
            async save(state) {
                fs.mkdirSync(path.dirname(localFile), { recursive: true });
                fs.writeFileSync(localFile + '.tmp', JSON.stringify(state, null, 2));
                fs.renameSync(localFile + '.tmp', localFile);
            }
        };
    }

    if (mode !== 'supabase') {
        throw new Error('DATABASE_PROVIDER must be either "supabase" or "local".');
    }

    const projectUrl = String(env.SUPABASE_URL || '').trim().replace(/\/+$/, '');
    const serviceRoleKey = String(env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
    if (!projectUrl || !serviceRoleKey) {
        throw new Error('Supabase storage requires SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY.');
    }

    let parsedUrl;
    try {
        parsedUrl = new URL(projectUrl);
    } catch {
        throw new Error('SUPABASE_URL must be a valid Supabase project URL.');
    }
    const localHost = ['localhost', '127.0.0.1', '[::1]'].includes(parsedUrl.hostname);
    if (parsedUrl.protocol !== 'https:' && !(parsedUrl.protocol === 'http:' && localHost)) {
        throw new Error('SUPABASE_URL must use HTTPS except for a local Supabase development instance.');
    }

    async function request(method, query, payload) {
        let response;
        try {
            response = await fetchImpl(`${projectUrl}/rest/v1/medicare_state${query}`, {
                method,
                headers: {
                    apikey: serviceRoleKey,
                    Authorization: `Bearer ${serviceRoleKey}`,
                    Accept: 'application/json',
                    ...(payload ? {
                        'Content-Type': 'application/json',
                        Prefer: 'resolution=merge-duplicates,return=minimal'
                    } : {})
                },
                ...(payload ? { body: JSON.stringify(payload) } : {}),
                signal: AbortSignal.timeout(15000)
            });
        } catch {
            throw new Error('Unable to connect to Supabase storage.');
        }

        if (!response.ok) {
            throw new Error(`Supabase storage request failed (HTTP ${response.status}). Check the project URL, service-role key, and database schema.`);
        }
        if (method === 'GET') {
            try {
                return await response.json();
            } catch {
                throw new Error('Supabase returned an invalid state response.');
            }
        }
        return null;
    }

    async function read() {
        const rows = await request('GET', '?id=eq.true&select=payload', null);
        if (!Array.isArray(rows) || rows.length > 1) {
            throw new Error('Supabase returned an invalid Medicare state row.');
        }
        if (!rows.length) return null;
        const payload = rows[0].payload;
        if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
            throw new Error('Supabase Medicare state is not a JSON object.');
        }
        return payload;
    }

    async function save(state) {
        await request('POST', '?on_conflict=id', {
            id: true,
            payload: state,
            updated_at: new Date().toISOString()
        });
    }

    return {
        mode,
        read,
        async load(initialState) {
            const current = await read();
            if (current !== null) return current;
            await save(initialState);
            return initialState;
        },
        save
    };
}

module.exports = { createStorage };
