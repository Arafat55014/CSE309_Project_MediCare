const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { validDate, validReminder } = require('../backend/validation');
const { getPaymentAdapter, createBkashAdapter, createNagadAdapter } = require('../backend/payment-adapters');
const { matchesBkashPayment, isVerifiedBkashPayment } = require('../backend/payment-verification');
const { createStorage } = require('../backend/storage');
const { handleHealthTrackerApi } = require('../backend/health-tracker-api');

test('validDate accepts real calendar dates and leap days', () => {
    assert.equal(validDate('2024-02-29'), true);
    assert.equal(validDate('2026-12-05'), true);
});

test('validDate rejects impossible dates and malformed values', () => {
    for (const value of ['2023-02-29', '2026-02-31', '2026-04-31', '0000-01-01', '2026-2-05', null]) {
        assert.equal(validDate(value), false, String(value));
    }
});

test('validReminder rejects impossible calendar dates', () => {
    const reminder = {
        id: 'reminder-1',
        name: 'Demo medicine',
        dosage: 'Example only',
        time: '09:30',
        startDate: '2026-02-31',
        endDate: '2026-03-10',
        takenDates: []
    };

    assert.equal(validReminder(reminder), false);
    assert.equal(validReminder({ ...reminder, startDate: '2026-03-01', takenDates: ['2026-02-31'] }), false);
    assert.equal(validReminder({ ...reminder, startDate: '2026-03-01', takenDates: [] }), true);
});

test('demo payment adapters are isolated and generate unique simulated references', () => {
    const bkash = getPaymentAdapter('Demo bKash');
    const nagad = getPaymentAdapter('Demo Nagad');
    assert.notEqual(bkash.id, nagad.id);
    assert.match(bkash.createTransactionReference(), /^TEST-/);
    assert.match(nagad.createTransactionReference(), /^TEST-/);
    assert.equal(getPaymentAdapter('Credit card'), null);
});

test('bKash sandbox adapter grants one cached token and uses hosted create, execute, and query APIs', async () => {
    const env = {
        BKASH_SANDBOX_ENABLED: 'true',
        BKASH_APP_KEY: 'test-app-key',
        BKASH_APP_SECRET: 'test-app-secret',
        BKASH_USERNAME: 'test-merchant',
        BKASH_PASSWORD: 'test-password',
        BKASH_CALLBACK_BASE_URL: 'https://callback.example'
    };
    const calls = [];
    const fakeFetch = async (url, options) => {
        const body = JSON.parse(options.body);
        calls.push({ url, options, body });
        if (url.endsWith('/auth/grant-token')) {
            return { ok: true, json: async () => ({ statusCode: '0000', id_token: 'sandbox-token', refresh_token: 'sandbox-refresh', expires_in: 3600 }) };
        }
        if (url.endsWith('/payment/create')) {
            return { ok: true, json: async () => ({ paymentId: 'sandbox-payment-id', bKashURL: 'https://sandbox.payment.bkash.com/?paymentId=sandbox-payment-id' }) };
        }
        if (url.endsWith('/payment/execute')) {
            return { ok: true, json: async () => ({ paymentId: body.paymentId, transactionStatus: 'Completed' }) };
        }
        if (url.endsWith('/query/payment')) {
            return { ok: true, json: async () => ({ paymentId: body.paymentId, transactionStatus: 'Completed' }) };
        }
        throw new Error('Unexpected sandbox endpoint');
    };
    const adapter = createBkashAdapter(env, fakeFetch);
    const intent = { id: 'local-intent-id', amount: 500, invoiceNumber: 'MED-local-intent-id' };

    const checkout = await adapter.createPayment(intent);
    assert.deepEqual(checkout, {
        paymentId: 'sandbox-payment-id',
        checkoutURL: 'https://sandbox.payment.bkash.com/?paymentId=sandbox-payment-id'
    });
    await adapter.executePayment(checkout.paymentId);
    await adapter.queryPayment(checkout.paymentId);

    assert.equal(calls.length, 4);
    assert.equal(calls[0].options.headers.username, 'test-merchant');
    assert.equal(calls[0].options.headers.password, 'test-password');
    assert.equal(calls[1].options.headers.Authorization, 'sandbox-token');
    assert.equal(calls[1].options.headers['X-App-Key'], 'test-app-key');
    assert.equal(calls[1].body.amount, '500.00');
    assert.equal(calls[1].body.currency, 'BDT');
    assert.equal(calls[1].body.intent, 'sale');
    assert.equal(calls[1].body.callbackURL, 'https://callback.example/api/bkash/callback?reference=local-intent-id');
    assert.equal(calls[1].body.payerReference, 'MED-local-intent-id');
});

test('bKash sandbox requires explicit enablement, complete configuration, and its hosted checkout URL', async () => {
    assert.equal(createBkashAdapter({}).enabled, false);
    assert.throws(() => createBkashAdapter({
        BKASH_SANDBOX_ENABLED: 'true',
        BKASH_APP_KEY: 'only-a-key'
    }), /requires all four bKash sandbox credentials/);

    const env = {
        BKASH_SANDBOX_ENABLED: 'true',
        BKASH_APP_KEY: 'key',
        BKASH_APP_SECRET: 'secret',
        BKASH_USERNAME: 'merchant',
        BKASH_PASSWORD: 'password',
        BKASH_CALLBACK_BASE_URL: 'https://callback.example'
    };
    const adapter = createBkashAdapter(env, async url => ({
        ok: true,
        json: async () => url.endsWith('/auth/grant-token')
            ? { statusCode: '0000', id_token: 'token', refresh_token: 'refresh' }
            : { paymentId: 'provider-id', bKashURL: 'https://attacker.example/checkout' }
    }));
    await assert.rejects(() => adapter.createPayment({ id: 'intent', amount: 500, invoiceNumber: 'MED-intent' }), /unexpected checkout response/);
});

test('Nagad remains a distinct disabled adapter until an authorized API contract is configured', async () => {
    const nagad = createNagadAdapter();
    assert.equal(nagad.id, 'nagad');
    assert.equal(nagad.enabled, false);
    await assert.rejects(() => nagad.createPayment({}), /not configured/);
});

test('bKash verification requires matching payment, invoice, amount, BDT sale, completion, and transaction ID', () => {
    const intent = {
        id: 'local-intent-id',
        providerPaymentId: 'provider-payment',
        invoiceNumber: 'MED-intent',
        amount: 500
    };
    const result = {
        paymentId: 'provider-payment',
        merchantInvoice: 'MED-intent',
        amount: '500.00',
        currency: 'BDT',
        intent: 'sale',
        payerReference: 'MED-local-intent-id',
        transactionStatus: 'Completed',
        verificationStatus: 'Complete',
        trxId: 'provider-transaction'
    };
    assert.equal(matchesBkashPayment(intent, result), true);
    assert.equal(isVerifiedBkashPayment(intent, result), true);
    for (const altered of [
        { paymentId: 'different-payment' },
        { merchantInvoice: 'different-invoice' },
        { amount: '1.00' },
        { currency: 'USD' },
        { intent: 'authorization' },
        { payerReference: 'MED-another-intent' },
        { transactionStatus: 'Initiated' },
        { verificationStatus: 'Incomplete' },
        { trxId: '' }
    ]) {
        const record = { ...result, ...altered };
        assert.equal(isVerifiedBkashPayment(intent, record), false);
    }
});

test('Supabase storage persists domain entities in relational tables and round-trips them', async () => {
    const env = {
        DATABASE_PROVIDER: 'supabase',
        SUPABASE_URL: 'https://medicare-test.supabase.co',
        SUPABASE_SERVICE_ROLE_KEY: 'test-service-role-secret'
    };
    const calls = [];
    const remoteRows = {};
    const users = [
        { id: 'patient-1', username: 'patient', role: 'patient', fullName: 'Demo Patient', password: 'hash', mrn: 'MRN-1', age: 30 },
        { id: 'doctor-user-1', username: 'doctor', role: 'doctor', fullName: 'Dr. Demo', password: 'hash' }
    ];
    const initial = {
        users,
        doctors: [{
            id: 'DOC-1', username: 'doctor', full_name: 'Dr. Demo', specialty: 'Medicine',
            department_name: 'Medicine', consultationFee: 500, qualification: 'MBBS'
        }],
        visits: [{
            uniqueId: 'visit-1', name: 'Demo Patient', patientAccount: 'patient',
            doctorId: 'DOC-1', doctorName: 'Dr. Demo', date: '2026-12-10',
            startTime: '09:00', status: 'Waiting', consultationMode: 'in-person',
            paymentStatus: 'Unpaid'
        }],
        health: {
            'patient-1': [{
                id: 'record-1', measured_at: '2026-12-06T09:00:00.000Z',
                pulse_bpm: 72, context: 'Resting', notes: '',
                measurement_source: 'Home', heart_rate_context: 'Resting'
            }]
        },
        wellness: {
            'patient-1': [{
                id: 'wellness-1', logDate: '2026-12-06', sleepMinutes: 420, mood: 'Calm',
                waterAmount: 5, waterUnit: 'glasses', createdAt: '2026-12-06T09:00:00.000Z',
                updatedAt: '2026-12-06T09:00:00.000Z'
            }]
        },
        symptoms: {
            'patient-1': [{
                id: 'symptom-1', wellnessLogId: 'wellness-1', symptomName: 'Headache',
                severity: 'Mild', onsetDate: '2026-12-06', createdAt: '2026-12-06T09:00:00.000Z'
            }]
        },
        labs: {
            'patient-1': [{
                id: 'lab-1', testName: 'HbA1c', resultValue: '5.4', resultUnit: '%',
                testDate: '2026-12-06', referenceRange: 'As printed',
                createdAt: '2026-12-06T09:00:00.000Z', updatedAt: '2026-12-06T09:00:00.000Z'
            }]
        },
        wellnessReminders: {
            'patient-1': { enabled: true, reminderTime: '20:00', timezone: 'Asia/Dhaka' }
        },
        reminders: {},
        sharing: { 'patient-1': true },
        sessions: {}
    };
    const storage = createStorage({
        env,
        fetchImpl: async (url, options) => {
            calls.push({ url, options });
            const parsed = new URL(url);
            const table = parsed.pathname.split('/').at(-1);
            remoteRows[table] ||= [];
            if (options.method === 'GET') {
                const offset = Number(parsed.searchParams.get('offset') || 0);
                const limit = Number(parsed.searchParams.get('limit') || 1000);
                return { ok: true, json: async () => remoteRows[table].slice(offset, offset + limit) };
            }
            if (options.method === 'POST') {
                const rows = JSON.parse(options.body);
                const key = parsed.searchParams.get('on_conflict');
                for (const row of rows) {
                    const index = remoteRows[table].findIndex(existing => existing[key] === row[key]);
                    if (index < 0) remoteRows[table].push(row);
                    else remoteRows[table][index] = { ...remoteRows[table][index], ...row };
                }
            }
            return { ok: true };
        }
    });

    assert.equal(await storage.load({ users: [], visits: [] }).then(state => state.users.length), 0);
    await storage.save(initial);
    assert.equal(remoteRows.users.length, 2);
    assert.equal(remoteRows.patients.length, 1);
    assert.equal(remoteRows.doctors.length, 1);
    assert.equal(remoteRows.appointments[0].unique_id, 'visit-1');
    assert.equal(remoteRows.health_records[0].pulse_bpm, 72);
    assert.equal(remoteRows.health_records[0].measurement_source, 'Home');
    assert.equal(remoteRows.daily_wellness_logs[0].sleep_minutes, 420);
    assert.equal(remoteRows.symptom_logs[0].wellness_log_id, 'wellness-1');
    assert.equal(remoteRows.lab_reports[0].test_name, 'HbA1c');
    assert.equal(remoteRows.wellness_reminder_preferences[0].enabled, true);
    assert.equal(calls.every(call => !call.url.includes('medicare_state')), true);
    const write = calls.find(call => call.options.method === 'POST');
    assert.equal(write.options.headers.apikey, env.SUPABASE_SERVICE_ROLE_KEY);
    assert.equal(write.options.headers.Authorization, 'Bearer ' + env.SUPABASE_SERVICE_ROLE_KEY);
    assert.equal(write.options.headers.Prefer, 'resolution=merge-duplicates,return=minimal');
    const restored = await storage.read();
    assert.equal(restored.users.find(user => user.id === 'patient-1').mrn, 'MRN-1');
    assert.equal(restored.visits[0].uniqueId, 'visit-1');
    assert.equal(restored.health['patient-1'][0].pulse_bpm, 72);
    assert.equal(restored.health['patient-1'][0].measurement_source, 'Home');
    assert.equal(restored.wellness['patient-1'][0].sleepMinutes, 420);
    assert.equal(restored.symptoms['patient-1'][0].symptomName, 'Headache');
    assert.equal(restored.labs['patient-1'][0].resultValue, '5.4');
    assert.equal(restored.wellnessReminders['patient-1'].reminderTime, '20:00');
    assert.equal(restored.sharing['patient-1'], true);
    const writeCount = calls.filter(call => call.options.method === 'POST').length;
    await storage.merge(initial);
    assert.equal(calls.filter(call => call.options.method === 'POST').length, writeCount);
    const conflictingState = structuredClone(initial);
    conflictingState.users[0].fullName = 'Different name';
    assert.throws(() => storage.validateMerge(conflictingState), /already contains different data/);
});

test('wellness API upserts one daily check-in and keeps patient-owned records isolated', () => {
    const date = new Intl.DateTimeFormat('en-GB', {
        timeZone: 'Asia/Dhaka', year: 'numeric', month: '2-digit', day: '2-digit'
    }).formatToParts(new Date()).reduce((value, part) => {
        if (part.type !== 'literal') value[part.type] = part.value;
        return value;
    }, {});
    const today = `${date.year}-${date.month}-${date.day}`;
    const yesterdayDate = new Date(`${today}T12:00:00Z`);
    yesterdayDate.setUTCDate(yesterdayDate.getUTCDate() - 1);
    const yesterday = yesterdayDate.toISOString().slice(0, 10);
    const patient = { id: 'patient-1', username: 'patient', role: 'patient' };
    const otherPatient = { id: 'patient-2', username: 'other', role: 'patient' };
    const doctor = { id: 'doctor-1', username: 'doctor', role: 'doctor', doctorId: 'DOC-1' };
    const state = {
        users: [patient, otherPatient],
        visits: [{ uniqueId: 'visit-1', patientAccount: 'patient', doctorId: 'DOC-1', status: 'Completed' }],
        health: {}, wellness: {}, symptoms: {}, labs: {}, wellnessReminders: {}, notices: {}, sharing: {}
    };
    const fail = (status, message) => { throw Object.assign(new Error(message), { status }); };
    const persist = () => {};
    const call = (path, method, body, user = patient) => {
        const url = new URL(`http://localhost/api${path}`);
        return handleHealthTrackerApi({
            path: url.pathname.slice(4), method, body, url,
            user, state, fail, persist,
            enrich: visit => visit
        });
    };

    const first = call('/wellness', 'POST', { logDate: today, mood: 'Calm', patient_id: 'patient-2' });
    const update = call('/wellness', 'POST', { logDate: today, mood: 'Happy', symptoms: [{
        symptomName: 'Headache', severity: 'Mild', onsetDate: today
    }] });
    assert.equal(first.id, update.id);
    assert.equal(update.updatedExisting, true);
    assert.equal(state.wellness['patient-1'].length, 1);
    assert.equal(state.wellness['patient-1'][0].mood, 'Happy');
    assert.equal(state.wellness['patient-2'], undefined);
    assert.equal(call('/wellness/today', 'GET', {}, otherPatient), null);
    assert.throws(() => call('/wellness', 'POST', { logDate: '2099-01-01', mood: 'Happy' }), /not in the future/);
    assert.throws(() => call('/wellness', 'POST', { logDate: yesterday }), /at least one wellness field/);

    const older = call('/wellness', 'POST', { logDate: yesterday, energyLevel: 'Moderate' });
    assert.throws(() => call(`/wellness/${encodeURIComponent(first.id)}`, 'PUT', {
        logDate: yesterday, mood: 'Calm'
    }), /already exists/);
    assert.equal(call('/wellness?from=' + yesterday + '&to=' + today, 'GET', {}).length, 2);
    assert.equal(call('/wellness/trends?from=' + today + '&to=' + today, 'GET', {}).wellness.length, 1);
    assert.equal(call('/wellness/today?date=' + today, 'GET', {}).id, first.id);

    const symptom = call('/health/symptoms', 'POST', {
        symptomName: 'Other', otherSymptom: 'Demo symptom', severity: 'Moderate', onsetDate: today
    });
    assert.equal(call('/health/symptoms', 'GET', {}, otherPatient).length, 0);
    assert.equal(call(`/health/symptoms?from=${today}&to=${today}`, 'GET', {}).length, 2);
    assert.equal(call('/health/symptoms/' + symptom.id, 'PUT', {
        symptomName: 'Other', otherSymptom: 'Updated demo symptom', severity: 'Mild'
    }).otherSymptom, 'Updated demo symptom');
    assert.throws(() => call('/health/symptoms', 'GET', {}, doctor), /Patient access required/);

    const lab = call('/health/labs', 'POST', {
        testName: 'Custom test', resultValue: 'Reported result', resultUnit: 'unit',
        referenceRange: 'Printed on report', testDate: today, measurementSource: 'Demo lab',
        notes: 'Private laboratory note'
    });
    assert.equal(call('/health/labs', 'GET', {}, otherPatient).length, 0);
    assert.equal(call('/health/labs/' + lab.id, 'PUT', {
        testName: 'Custom test', resultValue: 'Updated', testDate: today
    }).resultValue, 'Updated');

    const measurement = call('/health/records', 'POST', {
        pulse_bpm: 72, measurement_source: 'Home', heart_rate_context: 'Resting',
        measured_at: new Date().toISOString(), patient_id: 'patient-2', notes: 'Private measurement note'
    });
    assert.equal(state.health['patient-1'][0].measurement_source, 'Home');
    assert.equal(call('/health/records', 'GET', {}, otherPatient).length, 0);
    assert.throws(() => call('/health/records', 'POST', { measurement_source: 'Home' }), /at least one measurement/);
    assert.equal(call('/health/records/' + measurement.id, 'PUT', {
        pulse_bpm: 75, measured_at: new Date().toISOString()
    }).pulse_bpm, 75);

    state.sharing['patient-1'] = true;
    const shared = call('/v4/visit/visit-1', 'GET', {}, doctor);
    assert.equal(shared.wellness[0].mood, 'Happy');
    assert.equal(shared.wellness[0].notes, undefined);
    assert.equal(shared.symptoms.length, 2);
    assert.equal(shared.symptoms[0].notes, undefined);
    assert.equal(shared.labs[0].notes, undefined);
    assert.equal(shared.health[0].notes, undefined);
    assert.throws(() => call('/v4/visit/visit-1', 'GET', {}, { ...doctor, doctorId: 'DOC-OTHER' }), /Visit not found/);
    state.sharing['patient-1'] = false;
    assert.equal(call('/v4/visit/visit-1', 'GET', {}, doctor).wellness.length, 0);

    const preferences = call('/wellness/reminder-preferences', 'PUT', {
        enabled: true, reminderTime: '00:00', timezone: 'Asia/Dhaka'
    }, otherPatient);
    assert.equal(preferences.enabled, true);
    call('/wellness/reminder-preferences', 'GET', {}, otherPatient);
    call('/wellness/reminder-preferences', 'GET', {}, otherPatient);
    const reminders = state.notices['patient-2'].filter(item => item.id.startsWith('wellness-checkin-'));
    assert.equal(reminders.length, 1);

    assert.equal(call('/health/symptoms/' + symptom.id, 'DELETE', {}).ok, true);
    assert.equal(call('/health/labs/' + lab.id, 'DELETE', {}).ok, true);
    assert.equal(call('/health/records/' + measurement.id, 'DELETE', {}).ok, true);
    assert.equal(call('/wellness/' + older.id, 'DELETE', {}).ok, true);
    assert.equal(call('/wellness/' + first.id, 'DELETE', {}).ok, true);
    assert.equal(state.symptoms['patient-1'].find(item => item.wellnessLogId === null)?.symptomName, 'Headache');
});

test('Supabase storage initializes an empty state and fails closed without credentials', async () => {
    assert.throws(() => createStorage({ env: { DATABASE_PROVIDER: 'supabase' } }), /requires SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY/);
    const calls = [];
    const initial = { users: [], visits: [] };
    const storage = createStorage({
        env: {
            DATABASE_PROVIDER: 'supabase',
            SUPABASE_URL: 'https://medicare-test.supabase.co',
            SUPABASE_SERVICE_ROLE_KEY: 'test-key'
        },
        fetchImpl: async (url, options) => {
            calls.push({ url, options });
            return options.method === 'GET'
                ? { ok: true, json: async () => [] }
                : { ok: true };
        }
    });
    assert.equal(await storage.load(initial), initial);
    assert.equal(calls.length > 10, true);
    assert.equal(calls.every(call => call.options.method === 'GET'), true);
    assert.throws(() => createStorage({
        env: {
            DATABASE_PROVIDER: 'supabase',
            SUPABASE_URL: 'postgresql://db.example.test:5432/postgres',
            SUPABASE_SERVICE_ROLE_KEY: 'test-key'
        }
    }), /must use HTTPS/);
});

test('Supabase startup reports missing schema and service-role permissions without exposing credentials', async () => {
    const env = {
        DATABASE_PROVIDER: 'supabase',
        SUPABASE_URL: 'https://medicare-test.supabase.co',
        SUPABASE_SERVICE_ROLE_KEY: 'test-only-secret'
    };
    const missingTableStorage = createStorage({
        env,
        fetchImpl: async () => ({
            ok: false,
            status: 404,
            json: async () => ({ code: 'PGRST205' })
        })
    });
    await assert.rejects(
        missingTableStorage.load({ users: [], visits: [] }),
        error => error.message.includes('"public.users"')
            && error.message.includes('supabase/setup.sql')
            && error.message.includes('schema cache')
            && !error.message.includes(env.SUPABASE_SERVICE_ROLE_KEY)
            && error.databaseDiagnostic.operation === 'GET'
            && error.databaseDiagnostic.table === 'users'
            && error.databaseDiagnostic.code === 'PGRST205'
    );

    const healthyStorage = createStorage({
        env,
        fetchImpl: async (url, options) => {
            assert.match(url, /\/rest\/v1\/users\?select=id&limit=1$/);
            assert.equal(options.method, 'GET');
            return { ok: true, json: async () => [] };
        }
    });
    assert.equal(await healthyStorage.healthCheck(), true);

    const permissionStorage = createStorage({
        env,
        fetchImpl: async () => ({
            ok: false,
            status: 403,
            json: async () => ({ code: '42501' })
        })
    });
    await assert.rejects(
        permissionStorage.load({ users: [], visits: [] }),
        /service_role table\/schema permissions/
    );
});

test('Supabase reads retry a transient timeout once, while writes are never retried', async () => {
    let userReads = 0;
    const readStorage = createStorage({
        env: {
            DATABASE_PROVIDER: 'supabase',
            SUPABASE_URL: 'https://medicare-test.supabase.co',
            SUPABASE_SERVICE_ROLE_KEY: 'test-key'
        },
        fetchImpl: async (url, options) => {
            if (new URL(url).pathname.endsWith('/users') && options.method === 'GET') {
                userReads += 1;
                if (userReads === 1) {
                    const error = new Error('temporary request timeout');
                    error.name = 'TimeoutError';
                    throw error;
                }
            }
            return options.method === 'GET'
                ? { ok: true, json: async () => [] }
                : { ok: true };
        }
    });
    const initial = { users: [], visits: [] };
    assert.equal(await readStorage.load(initial), initial);
    assert.equal(userReads, 2);

    let writes = 0;
    const writeStorage = createStorage({
        env: {
            DATABASE_PROVIDER: 'supabase',
            SUPABASE_URL: 'https://medicare-test.supabase.co',
            SUPABASE_SERVICE_ROLE_KEY: 'test-key'
        },
        fetchImpl: async (_url, options) => {
            if (options.method === 'POST') {
                writes += 1;
                return { ok: false, status: 503, json: async () => ({ code: 'PGRST000' }) };
            }
            return { ok: true, json: async () => [] };
        }
    });
    await assert.rejects(writeStorage.save({
        users: [{ id: 'patient-1', username: 'patient', role: 'patient', fullName: 'Patient', password: 'hash' }],
        visits: [],
        doctors: [],
        sessions: {}
    }));
    assert.equal(writes, 1);
});

test('local JSON storage remains explicit and round-trips the Medicare state', async () => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'medicare-storage-'));
    const file = path.join(directory, 'state.json');
    try {
        const storage = createStorage({ env: { DATABASE_PROVIDER: 'local' }, localFile: file });
        const state = { users: [{ username: 'patient' }], visits: [] };
        assert.deepEqual(await storage.load({ users: [], visits: [] }), { users: [], visits: [] });
        await storage.save(state);
        assert.deepEqual(await storage.load({}), state);
    } finally {
        fs.rmSync(directory, { recursive: true, force: true });
    }
});
