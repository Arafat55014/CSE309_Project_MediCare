const crypto = require('node:crypto');
const { validDate } = require('./validation');

const symptomNames = new Set([
    'Headache', 'Fever', 'Cough', 'Sore throat', 'Fatigue', 'Dizziness',
    'Nausea', 'Body ache', 'Stomach discomfort', 'Runny nose', 'Other', 'No symptoms'
]);
const optionSets = {
    sleepQuality: new Set(['Poor', 'Fair', 'Good', 'Very Good']),
    activityType: new Set(['Walking', 'Cycling', 'Exercise', 'Rest', 'Other']),
    mood: new Set(['Happy', 'Calm', 'Neutral', 'Sad', 'Stressed']),
    energyLevel: new Set(['Low', 'Moderate', 'High']),
    stressLevel: new Set(['Low', 'Moderate', 'High']),
    appetite: new Set(['Reduced', 'Usual', 'Increased']),
    generalHealth: new Set(['Feeling well', 'Mild discomfort', 'Unwell'])
};
const measurementOptions = {
    bp_arm: new Set(['Left', 'Right', 'Not specified']),
    bp_position: new Set(['Seated', 'Standing', 'Lying', 'Not specified']),
    bp_device: new Set(['Upper-arm cuff', 'Wrist cuff', 'Manual cuff', 'Not specified']),
    measurement_source: new Set(['Home', 'Hospital', 'Diagnostic Center', 'Wearable Device', 'Not specified']),
    glucose_context: new Set(['Fasting', 'Before meal', 'After meal', 'Random', 'Bedtime', 'Not specified']),
    heart_rate_context: new Set(['Resting', 'After physical activity', 'Not specified']),
    temperature_site: new Set(['Oral', 'Forehead', 'Underarm', 'Ear', 'Not specified'])
};
const measurementBounds = {
    systolic_bp: [1, 400],
    diastolic_bp: [1, 400],
    glucose_mgdl: [1, 2000],
    pulse_bpm: [1, 400],
    weight_kg: [0.1, 1000],
    height_cm: [1, 300],
    temperature_c: [20, 50],
    spo2_pct: [1, 100]
};

const nowIso = () => new Date().toISOString();
const todayUtc = () => currentDateInTimezone('Asia/Dhaka');
const empty = value => value === undefined || value === null || value === '';
const inRange = (value, range) => value === null || (Number.isFinite(value) && value >= range[0] && value <= range[1]);
const dateWithinToday = value => validDate(value) && value <= todayUtc();
const text = (value, max, label, fail) => {
    if (empty(value)) return '';
    if (typeof value !== 'string' || value.length > max) fail(400, `Invalid ${label}.`);
    return value.trim();
};

function requirePatient(user, fail) {
    if (user.role !== 'patient') fail(403, 'Patient access required.');
}

function patientRows(state, key, userId) {
    state[key] ||= {};
    return state[key][userId] ||= [];
}

function optionalNumber(value, label, min, max, fail, integer = false) {
    if (empty(value)) return null;
    const number = Number(value);
    if (!Number.isFinite(number) || number < min || number > max || (integer && !Number.isInteger(number))) {
        fail(400, `Invalid ${label}.`);
    }
    return number;
}

function optionalChoice(value, choices, label, fail) {
    if (empty(value)) return '';
    if (typeof value !== 'string' || !choices.has(value)) fail(400, `Invalid ${label}.`);
    return value;
}

function validateSymptoms(value, fail) {
    if (value === undefined) return null;
    if (!Array.isArray(value) || value.length > symptomNames.size) fail(400, 'Invalid symptom list.');
    const seen = new Set();
    const result = value.map(item => {
        if (!item || typeof item !== 'object' || Array.isArray(item) || !symptomNames.has(item.symptomName)) {
            fail(400, 'Invalid symptom entry.');
        }
        const symptomName = item.symptomName;
        const otherSymptom = text(item.otherSymptom, 120, 'custom symptom', fail);
        const severity = optionalChoice(item.severity, new Set(['Mild', 'Moderate', 'Severe']), 'symptom severity', fail);
        const onsetDate = empty(item.onsetDate) ? '' : item.onsetDate;
        if (onsetDate && !dateWithinToday(onsetDate)) fail(400, 'Symptom onset date must be valid and not in the future.');
        const notes = text(item.notes, 1000, 'symptom notes', fail);
        const key = `${symptomName}:${otherSymptom.toLowerCase()}`;
        if (seen.has(key)) fail(400, 'Duplicate symptom entry.');
        seen.add(key);
        if (symptomName === 'Other' && !otherSymptom) fail(400, 'Describe the other symptom.');
        if (symptomName === 'No symptoms' && value.length !== 1) fail(400, 'No symptoms cannot be combined with other symptoms.');
        return { symptomName, otherSymptom, severity, onsetDate, notes };
    });
    return result;
}

function makeWellnessRecord(body, existing, fail) {
    const logDate = body.logDate || body.log_date;
    if (!dateWithinToday(logDate)) fail(400, 'Choose a valid check-in date that is not in the future.');
    const record = {
        id: existing?.id || crypto.randomUUID(),
        logDate,
        sleepMinutes: optionalNumber(body.sleepMinutes, 'sleep duration', 0, 1440, fail, true),
        sleepQuality: optionalChoice(body.sleepQuality, optionSets.sleepQuality, 'sleep quality', fail),
        waterAmount: optionalNumber(body.waterAmount, 'water amount', 0, 10000, fail),
        waterUnit: optionalChoice(body.waterUnit, new Set(['glasses', 'litres']), 'water unit', fail),
        activityType: optionalChoice(body.activityType, optionSets.activityType, 'activity type', fail),
        activityMinutes: optionalNumber(body.activityMinutes, 'activity duration', 0, 1440, fail, true),
        mood: optionalChoice(body.mood, optionSets.mood, 'mood', fail),
        energyLevel: optionalChoice(body.energyLevel, optionSets.energyLevel, 'energy level', fail),
        stressLevel: optionalChoice(body.stressLevel, optionSets.stressLevel, 'stress level', fail),
        appetite: optionalChoice(body.appetite, optionSets.appetite, 'appetite', fail),
        generalHealth: optionalChoice(body.generalHealth, optionSets.generalHealth, 'general health', fail),
        notes: text(body.notes, 2000, 'notes', fail),
        createdAt: existing?.createdAt || nowIso(),
        updatedAt: nowIso()
    };
    if ((record.waterAmount === null) !== !record.waterUnit) fail(400, 'Choose a unit when entering water intake.');
    const meaningful = [
        record.sleepMinutes, record.sleepQuality, record.waterAmount, record.activityType,
        record.activityMinutes, record.mood, record.energyLevel, record.stressLevel,
        record.appetite, record.generalHealth, record.notes
    ].some(value => !empty(value));
    if (!meaningful && !(Array.isArray(body.symptoms) && body.symptoms.length > 0)) {
        fail(400, 'Complete at least one wellness field or record a symptom.');
    }
    return record;
}

function replaceLinkedSymptoms(state, patientId, wellnessId, symptoms) {
    if (symptoms === null) return;
    const rows = patientRows(state, 'symptoms', patientId);
    const kept = rows.filter(row => row.wellnessLogId !== wellnessId);
    for (const symptom of symptoms) {
        kept.push({
            id: crypto.randomUUID(),
            wellnessLogId: wellnessId,
            ...symptom,
            createdAt: nowIso()
        });
    }
    state.symptoms[patientId] = kept;
}

function saveWellness(state, patientId, body, existing, fail) {
    const record = makeWellnessRecord(body, existing, fail);
    const wellness = patientRows(state, 'wellness', patientId);
    const conflicting = wellness.find(row => row.logDate === record.logDate && row.id !== record.id);
    if (conflicting) fail(409, 'A check-in already exists for that date. Edit the existing check-in instead.');
    const symptomEntries = validateSymptoms(body.symptoms, fail);
    const index = wellness.findIndex(row => row.id === record.id);
    if (index >= 0) wellness[index] = record;
    else wellness.push(record);
    replaceLinkedSymptoms(state, patientId, record.id, symptomEntries);
    return {
        ...record,
        symptoms: patientRows(state, 'symptoms', patientId).filter(row => row.wellnessLogId === record.id)
    };
}

function makeSymptom(body, existing, fail) {
    if (!body || typeof body !== 'object' || Array.isArray(body) || !symptomNames.has(body.symptomName)) {
        fail(400, 'Choose a valid symptom.');
    }
    const otherSymptom = text(body.otherSymptom, 120, 'custom symptom', fail);
    if (body.symptomName === 'Other' && !otherSymptom) fail(400, 'Describe the other symptom.');
    if (body.symptomName === 'No symptoms' && (body.severity || body.onsetDate || body.notes)) {
        fail(400, 'No symptoms cannot include severity, onset date, or symptom notes.');
    }
    const onsetDate = empty(body.onsetDate) ? '' : body.onsetDate;
    if (onsetDate && !dateWithinToday(onsetDate)) fail(400, 'Symptom onset date must be valid and not in the future.');
    return {
        id: existing?.id || crypto.randomUUID(),
        wellnessLogId: existing?.wellnessLogId || null,
        symptomName: body.symptomName,
        otherSymptom,
        severity: optionalChoice(body.severity, new Set(['Mild', 'Moderate', 'Severe']), 'symptom severity', fail),
        onsetDate,
        notes: text(body.notes, 1000, 'symptom notes', fail),
        createdAt: existing?.createdAt || nowIso()
    };
}

function makeLab(body, existing, fail) {
    if (!body || typeof body !== 'object' || Array.isArray(body)) fail(400, 'Invalid laboratory report.');
    const testName = text(body.testName, 120, 'test name', fail);
    const resultValue = text(body.resultValue, 120, 'test result', fail);
    const testDate = body.testDate;
    if (!testName || !resultValue || !dateWithinToday(testDate)) {
        fail(400, 'Test name, result, and a valid non-future test date are required.');
    }
    return {
        id: existing?.id || crypto.randomUUID(),
        testName,
        resultValue,
        resultUnit: text(body.resultUnit, 40, 'result unit', fail),
        referenceRange: text(body.referenceRange, 160, 'reported reference range', fail),
        testDate,
        measurementSource: text(body.measurementSource, 160, 'laboratory source', fail),
        notes: text(body.notes, 1500, 'laboratory notes', fail),
        attachmentPath: existing?.attachmentPath || '',
        createdAt: existing?.createdAt || nowIso(),
        updatedAt: nowIso()
    };
}

function filteredByDate(rows, from, to, field, fail) {
    if ((from && !validDate(from)) || (to && !validDate(to)) || (from && to && from > to)) {
        fail(400, 'Choose a valid date range.');
    }
    const valueFor = typeof field === 'function' ? field : row => row[field];
    return rows.filter(row => {
        const value = valueFor(row);
        return (!from || value >= from) && (!to || value <= to);
    });
}

function currentDateInTimezone(timeZone) {
    const parts = new Intl.DateTimeFormat('en-GB', {
        timeZone,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit'
    }).formatToParts(new Date());
    const values = Object.fromEntries(parts.map(part => [part.type, part.value]));
    return `${values.year}-${values.month}-${values.day}`;
}

function currentTimeInTimezone(timeZone) {
    return new Intl.DateTimeFormat('en-GB', {
        timeZone,
        hour: '2-digit',
        minute: '2-digit',
        hourCycle: 'h23'
    }).format(new Date());
}

function reminderPreference(state, user, method, body, fail, persist) {
    state.wellnessReminders ||= {};
    const previous = state.wellnessReminders[user.id] || {
        enabled: false,
        reminderTime: '20:00',
        timezone: 'UTC',
        lastNotifiedDate: ''
    };
    if (method === 'PUT') {
        if (typeof body.enabled !== 'boolean') fail(400, 'Choose whether the check-in reminder is enabled.');
        const reminderTime = body.reminderTime || previous.reminderTime;
        const timezone = body.timezone || previous.timezone;
        if (typeof reminderTime !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(reminderTime)) {
            fail(400, 'Choose a valid reminder time.');
        }
        if (typeof timezone !== 'string' || timezone.length > 80) fail(400, 'Choose a valid timezone.');
        try {
            new Intl.DateTimeFormat('en', { timeZone: timezone });
        } catch {
            fail(400, 'Choose a valid timezone.');
        }
        state.wellnessReminders[user.id] = {
            enabled: body.enabled,
            reminderTime,
            timezone,
            lastNotifiedDate: previous.lastNotifiedDate || '',
            updatedAt: nowIso()
        };
        persist();
    }
    const preference = state.wellnessReminders[user.id] || previous;
    const today = currentDateInTimezone(preference.timezone);
    const currentTime = currentTimeInTimezone(preference.timezone);
    const hasCheckIn = patientRows(state, 'wellness', user.id).some(row => row.logDate === today);
    if (preference.enabled && !hasCheckIn && currentTime >= preference.reminderTime && preference.lastNotifiedDate !== today) {
        state.notices ||= {};
        const notifications = state.notices[user.id] ||= [];
        const notificationId = `wellness-checkin-${user.id}-${today}`;
        if (!notifications.some(item => item.id === notificationId)) {
            notifications.push({
                id: notificationId,
                text: 'Your optional daily wellness check-in is ready when convenient.',
                at: nowIso(),
                read: false
            });
        }
        preference.lastNotifiedDate = today;
        preference.updatedAt = nowIso();
        persist();
    }
    return {
        enabled: Boolean(preference.enabled),
        reminderTime: preference.reminderTime || '20:00',
        timezone: preference.timezone || 'UTC',
        completedToday: hasCheckIn,
        notification: 'In-app reminders appear when you visit the tracker; browser delivery requires notification permission and the app to be open.'
    };
}

function clinicalRecord(body, existing, fail) {
    if (!body || typeof body !== 'object' || Array.isArray(body)) fail(400, 'Invalid measurement record.');
    const measuredAt = empty(body.measured_at) ? nowIso() : body.measured_at;
    const measuredTime = Date.parse(measuredAt);
    if (!Number.isFinite(measuredTime) || measuredTime > Date.now()) fail(400, 'Measurement date and time must be valid and not in the future.');
    const record = {
        id: existing?.id || crypto.randomUUID(),
        measured_at: new Date(measuredTime).toISOString(),
        notes: text(body.notes, 500, 'measurement notes', fail)
    };
    for (const [field, choices] of Object.entries(measurementOptions)) {
        record[field] = optionalChoice(body[field], choices, field.replaceAll('_', ' '), fail) || 'Not specified';
    }
    record.context = text(body.context, 120, 'measurement context', fail) || 'Not specified';
    for (const [field, range] of Object.entries(measurementBounds)) {
        record[field] = optionalNumber(body[field], field.replaceAll('_', ' '), range[0], range[1], fail);
    }
    if ((record.systolic_bp === null) !== (record.diastolic_bp === null)) {
        fail(400, 'Enter both systolic and diastolic blood pressure values.');
    }
    if (record.systolic_bp !== null && record.systolic_bp <= record.diastolic_bp) {
        fail(400, 'Systolic pressure must be greater than diastolic pressure.');
    }
    if (!Object.keys(measurementBounds).some(field => record[field] !== null)) {
        fail(400, 'Enter at least one measurement you actually recorded.');
    }
    record.createdAt = existing?.createdAt || nowIso();
    record.updatedAt = nowIso();
    return record;
}

function authorizedDoctorVisit(path, method, user, state, fail, enrich) {
    const match = path.match(/^\/v4\/visit\/([^/]+)$/);
    if (!match || method !== 'GET' || user.role !== 'doctor') return undefined;
    const visit = state.visits.find(item => item.uniqueId === decodeURIComponent(match[1]) && item.doctorId === user.doctorId);
    if (!visit) fail(404, 'Visit not found.');
    const patient = state.users.find(item => item.role === 'patient' && item.username === visit.patientAccount);
    if (!patient) return { visit: enrich(visit, user), history: [], health: [], wellness: [], symptoms: [], labs: [] };
    const shared = state.sharing?.[patient.id] === true;
    const history = state.visits.filter(item => item.patientAccount === patient.username
        && (item.doctorId === user.doctorId || shared));
    if (!shared) {
        return { visit: enrich(visit, user), history, health: [], wellness: [], symptoms: [], labs: [] };
    }
    const withoutNotes = ({ notes, attachmentPath, ...record }) => record;
    return {
        visit: enrich(visit, user),
        history,
        health: (state.health?.[patient.id] || []).map(withoutNotes),
        wellness: (state.wellness?.[patient.id] || []).slice().sort((a, b) => b.logDate.localeCompare(a.logDate))
            .slice(0, 30).map(withoutNotes),
        symptoms: (state.symptoms?.[patient.id] || []).slice().sort((a, b) => b.createdAt.localeCompare(a.createdAt))
            .slice(0, 50).map(withoutNotes),
        labs: (state.labs?.[patient.id] || []).slice().sort((a, b) => b.testDate.localeCompare(a.testDate))
            .slice(0, 30).map(withoutNotes)
    };
}

function handleHealthTrackerApi({ path, method, body, url, user, state, fail, persist, enrich }) {
    const doctorResponse = authorizedDoctorVisit(path, method, user, state, fail, enrich);
    if (doctorResponse !== undefined) return doctorResponse;

    if (path === '/health/records' || /^\/health\/records\/[^/]+$/.test(path)) {
        requirePatient(user, fail);
        const id = path.split('/')[3] ? decodeURIComponent(path.split('/')[3]) : null;
        const rows = patientRows(state, 'health', user.id);
        if (method === 'GET') {
            if (!id) return rows;
            const record = rows.find(item => item.id === id);
            if (!record) fail(404, 'Measurement not found.');
            return record;
        }
        if (method === 'POST' && id) fail(400, 'Use the measurement collection.');
        if (method === 'PUT' && !id) fail(400, 'Measurement ID required.');
        if (method === 'POST' || method === 'PUT') {
            const existing = id ? rows.find(item => item.id === id) : null;
            if (id && !existing) fail(404, 'Measurement not found.');
            const record = clinicalRecord(body, existing, fail);
            if (existing) rows[rows.indexOf(existing)] = record;
            else rows.unshift(record);
            persist();
            return record;
        }
        if (method === 'DELETE') {
            if (!id) fail(400, 'Measurement ID required.');
            const index = rows.findIndex(item => item.id === id);
            if (index < 0) fail(404, 'Measurement not found.');
            rows.splice(index, 1);
            persist();
            return { ok: true };
        }
        return undefined;
    }

    if (path === '/wellness' || path === '/wellness/today'
        || (/^\/wellness\/[^/]+$/.test(path) && !['/wellness/trends', '/wellness/reminder-preferences'].includes(path))) {
        requirePatient(user, fail);
        const wellness = patientRows(state, 'wellness', user.id);
        if (path === '/wellness/today' && method === 'GET') {
            const requestedDate = url.searchParams.get('date') || todayUtc();
            if (!dateWithinToday(requestedDate)) fail(400, 'Choose a valid non-future date.');
            return wellness.find(row => row.logDate === requestedDate) || null;
        }
        if (path === '/wellness' && method === 'GET') {
            const data = filteredByDate(wellness, url.searchParams.get('from'), url.searchParams.get('to'), 'logDate', fail);
            return data.slice().sort((a, b) => b.logDate.localeCompare(a.logDate));
        }
        const id = path.startsWith('/wellness/') && path !== '/wellness/today'
            ? decodeURIComponent(path.split('/')[2])
            : null;
        if (method === 'POST' && !id) {
            const date = body.logDate || body.log_date;
            const existing = wellness.find(row => row.logDate === date);
            const record = saveWellness(state, user.id, body, existing, fail);
            persist();
            return { ...record, updatedExisting: Boolean(existing) };
        }
        if (method === 'PUT' && id) {
            const existing = wellness.find(row => row.id === id);
            if (!existing) fail(404, 'Wellness check-in not found.');
            const record = saveWellness(state, user.id, body, existing, fail);
            persist();
            return record;
        }
        if (method === 'DELETE' && id) {
            const index = wellness.findIndex(row => row.id === id);
            if (index < 0) fail(404, 'Wellness check-in not found.');
            const [removed] = wellness.splice(index, 1);
            const symptoms = patientRows(state, 'symptoms', user.id);
            for (const symptom of symptoms) if (symptom.wellnessLogId === removed.id) symptom.wellnessLogId = null;
            persist();
            return { ok: true };
        }
        return undefined;
    }

    if (path === '/health/symptoms' || /^\/health\/symptoms\/[^/]+$/.test(path)) {
        requirePatient(user, fail);
        const rows = patientRows(state, 'symptoms', user.id);
        const id = path.split('/')[3] ? decodeURIComponent(path.split('/')[3]) : null;
        if (method === 'GET' && !id) {
            return filteredByDate(rows, url.searchParams.get('from'), url.searchParams.get('to'),
                row => row.onsetDate || row.createdAt.slice(0, 10), fail)
                .slice().sort((a, b) => b.createdAt.localeCompare(a.createdAt));
        }
        if (method === 'POST' && !id) {
            const record = makeSymptom(body, null, fail);
            rows.push(record);
            persist();
            return record;
        }
        if (method === 'PUT' && id) {
            const index = rows.findIndex(row => row.id === id);
            if (index < 0) fail(404, 'Symptom record not found.');
            rows[index] = makeSymptom(body, rows[index], fail);
            persist();
            return rows[index];
        }
        if (method === 'DELETE' && id) {
            const index = rows.findIndex(row => row.id === id);
            if (index < 0) fail(404, 'Symptom record not found.');
            rows.splice(index, 1);
            persist();
            return { ok: true };
        }
        return undefined;
    }

    if (path === '/health/labs' || /^\/health\/labs\/[^/]+$/.test(path)) {
        requirePatient(user, fail);
        const rows = patientRows(state, 'labs', user.id);
        const id = path.split('/')[3] ? decodeURIComponent(path.split('/')[3]) : null;
        if (method === 'GET' && !id) {
            return filteredByDate(rows, url.searchParams.get('from'), url.searchParams.get('to'), 'testDate', fail)
                .slice().sort((a, b) => b.testDate.localeCompare(a.testDate));
        }
        if (method === 'POST' && !id) {
            const record = makeLab(body, null, fail);
            rows.push(record);
            persist();
            return record;
        }
        if (method === 'PUT' && id) {
            const index = rows.findIndex(row => row.id === id);
            if (index < 0) fail(404, 'Laboratory report not found.');
            rows[index] = makeLab(body, rows[index], fail);
            persist();
            return rows[index];
        }
        if (method === 'DELETE' && id) {
            const index = rows.findIndex(row => row.id === id);
            if (index < 0) fail(404, 'Laboratory report not found.');
            rows.splice(index, 1);
            persist();
            return { ok: true };
        }
        return undefined;
    }

    if (path === '/wellness/reminder-preferences') {
        requirePatient(user, fail);
        if (method === 'GET' || method === 'PUT') return reminderPreference(state, user, method, body, fail, persist);
        return undefined;
    }

    if (path === '/wellness/trends' && method === 'GET') {
        requirePatient(user, fail);
        const wellness = patientRows(state, 'wellness', user.id);
        const symptoms = patientRows(state, 'symptoms', user.id);
        const from = url.searchParams.get('from');
        const to = url.searchParams.get('to');
        return {
            wellness: filteredByDate(wellness, from, to, 'logDate', fail),
            symptoms: symptoms.filter(row => {
                const date = row.onsetDate || row.createdAt.slice(0, 10);
                return (!from || date >= from) && (!to || date <= to);
            })
        };
    }

    if (path === '/health/trends' && method === 'GET') {
        requirePatient(user, fail);
        const rows = patientRows(state, 'health', user.id);
        const from = url.searchParams.get('from');
        const to = url.searchParams.get('to');
        if (from || to) {
            if ((from && !validDate(from)) || (to && !validDate(to)) || (from && to && from > to)) {
                fail(400, 'Choose a valid date range.');
            }
            return rows.filter(row => (!from || row.measured_at.slice(0, 10) >= from)
                && (!to || row.measured_at.slice(0, 10) <= to));
        }
        const days = Number(url.searchParams.get('days') || 7);
        if (![1, 7, 30].includes(days)) fail(400, 'Choose 1, 7 or 30 days.');
        return rows.filter(row => Date.parse(row.measured_at) >= Date.now() - days * 86400000);
    }

    if (path === '/health/summary' && method === 'GET') {
        requirePatient(user, fail);
        const date = url.searchParams.get('date') || todayUtc();
        if (!dateWithinToday(date)) fail(400, 'Choose a valid non-future date.');
        const wellness = patientRows(state, 'wellness', user.id);
        const measurements = patientRows(state, 'health', user.id);
        const symptoms = patientRows(state, 'symptoms', user.id);
        const visits = (state.visits || [])
            .filter(visit => visit.patientAccount === user.username && visit.date >= date
                && !['Cancelled', 'Completed'].includes(visit.status))
            .sort((a, b) => `${a.date} ${a.startTime || ''}`.localeCompare(`${b.date} ${b.startTime || ''}`));
        const latestMeasurement = measurements.slice().sort((a, b) => b.measured_at.localeCompare(a.measured_at))[0] || null;
        return {
            date,
            checkInCompleted: wellness.some(row => row.logDate === date),
            today: wellness.find(row => row.logDate === date) || null,
            latestWellness: wellness.slice().sort((a, b) => b.logDate.localeCompare(a.logDate))[0] || null,
            recentSymptoms: symptoms.slice().sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 5),
            latestMeasurement,
            upcomingConsultation: visits[0] || null,
            sharingEnabled: state.sharing?.[user.id] === true
        };
    }

    return undefined;
}

module.exports = { handleHealthTrackerApi };
