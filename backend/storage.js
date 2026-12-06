const fs = require('node:fs');
const path = require('node:path');

const TABLES = [
    { name: 'users', key: 'id' },
    { name: 'patients', key: 'user_id' },
    { name: 'doctors', key: 'id' },
    { name: 'sessions', key: 'token' },
    { name: 'appointments', key: 'unique_id' },
    { name: 'consultations', key: 'id' },
    { name: 'consultation_events', key: 'id' },
    { name: 'consultation_reminder_preferences', key: 'user_id' },
    { name: 'prescriptions', key: 'id' },
    { name: 'prescription_items', key: 'id' },
    { name: 'prescription_tests', key: 'id' },
    { name: 'health_records', key: 'id' },
    { name: 'daily_wellness_logs', key: 'id' },
    { name: 'symptom_logs', key: 'id' },
    { name: 'lab_reports', key: 'id' },
    { name: 'wellness_reminder_preferences', key: 'patient_id' },
    { name: 'health_record_shares', key: 'patient_id' },
    { name: 'medicine_reminders', key: 'id' },
    { name: 'medicine_reminder_times', key: 'id' },
    { name: 'medicine_logs', key: 'id' },
    { name: 'doctor_slots', key: 'id' },
    { name: 'payment_intents', key: 'id' },
    { name: 'payment_sessions', key: 'id' },
    { name: 'demo_wallets', key: 'id' },
    { name: 'demo_wallet_transactions', key: 'id' },
    { name: 'notifications', key: 'id' },
    { name: 'doctor_catalogs', key: 'doctor_id' },
    { name: 'consultation_messages', key: 'id' }
];

const UPSERT_ORDER = TABLES;
const DELETE_ORDER = [...TABLES].reverse();
const emptyRows = () => Object.fromEntries(TABLES.map(table => [table.name, []]));
const keyOf = (table, row) => String(row[table.key]);
const splitId = value => String(value ?? '');
const firstTime = value => typeof value === 'string' ? value.slice(0, 5) : value;
const timestampKeys = new Set([
    'created_at', 'paid_at', 'expires_at', 'measured_at', 'scheduled_at',
    'scheduled_end_at', 'doctor_joined_at', 'patient_joined_at', 'started_at',
    'ended_at', 'previous_scheduled_at', 'completed_at'
]);
const numericKeys = new Set([
    'amount', 'consultation_fee', 'age', 'experience_years', 'remaining_stock',
    'virtual_balance', 'balance_before', 'balance_after',
    'source_index', 'item_index', 'systolic_bp', 'diastolic_bp', 'pulse_bpm',
    'glucose_mgdl', 'spo2_pct', 'temperature_c', 'height_cm', 'weight_kg',
    'sleep_minutes', 'water_amount', 'activity_minutes'
]);
const ignoredMigrationKeys = new Set(['created_at', 'updated_at']);
const SUPABASE_REQUEST_TIMEOUT_MS = 20000;
const MAX_READ_RETRIES = 1;
const READ_RETRY_DELAY_MS = 200;

function diagnosticError(message, diagnostic) {
    const error = new Error(message);
    error.databaseDiagnostic = diagnostic;
    return error;
}

function safePostgrestCode(value) {
    return typeof value === 'string' && /^[A-Z0-9]+$/.test(value) ? value : undefined;
}

function safeNetworkCode(error) {
    const code = error?.cause?.code || error?.code;
    return typeof code === 'string' && /^(?:E[A-Z_]+|UND_ERR_[A-Z_]+)$/.test(code)
        ? code
        : undefined;
}

function logRequestDiagnostic(event, details) {
    console.warn(JSON.stringify({
        event,
        operation: details.operation,
        table: details.table,
        durationMs: details.durationMs,
        attempt: details.attempt,
        ...(details.httpStatus ? { httpStatus: details.httpStatus } : {}),
        ...(details.code ? { code: details.code } : {}),
        ...(details.category ? { category: details.category } : {})
    }));
}

function isRetryableFetchError(error) {
    return error?.name === 'TimeoutError'
        || error?.name === 'AbortError'
        || error?.name === 'TypeError'
        || Boolean(safeNetworkCode(error));
}

function isRetryableStatus(status) {
    return [408, 425, 429, 500, 502, 503, 504].includes(status);
}

function retryDelay(attempt) {
    return new Promise(resolve => setTimeout(resolve, READ_RETRY_DELAY_MS * attempt));
}

function sameValue(key, left, right) {
    if (left == null || right == null) return left == null && right == null;
    if (numericKeys.has(key)) return Number(left) === Number(right);
    if (key === 'start_time' || key === 'end_time' || key === 'reminder_time') {
        return String(left).slice(0, 5) === String(right).slice(0, 5);
    }
    if (timestampKeys.has(key)) return Date.parse(left) === Date.parse(right);
    if (Array.isArray(left) || Array.isArray(right)) return JSON.stringify(left) === JSON.stringify(right);
    return String(left) === String(right);
}

function equal(left, right) {
    if (!left || !right) return left === right;
    return Object.entries(right).every(([key, value]) =>
        key === 'updated_at' || sameValue(key, left[key], value)
    );
}

function toRows(state) {
    const rows = emptyRows();
    const users = Array.isArray(state.users) ? state.users : [];
    const patientsByUsername = new Map(users.map(user => [user.username, user]));
    const doctors = Array.isArray(state.doctors) ? state.doctors : [];
    const doctorById = new Map(doctors.map(doctor => [String(doctor.id), doctor]));

    rows.users = users.map(user => ({
        id: String(user.id),
        username: user.username,
        role: user.role,
        full_name: user.fullName,
        password_hash: user.password,
        email: user.email || null,
        phone: user.phone || null,
        created_at: user.createdAt || new Date(0).toISOString(),
        updated_at: user.updatedAt || new Date(0).toISOString()
    }));
    rows.patients = users.filter(user => user.role === 'patient').map(user => ({
        user_id: String(user.id),
        mrn: user.mrn || null,
        age: user.age ?? null,
        gender: user.gender || null,
        blood_group: user.bloodGroup || null,
        allergies: user.allergies || null,
        created_at: user.createdAt || new Date(0).toISOString(),
        updated_at: user.updatedAt || new Date(0).toISOString()
    }));

    rows.doctors = doctors.map(doctor => {
        const account = patientsByUsername.get(doctor.username);
        if (!account) {
            throw new Error(`Doctor ${doctor.id} has no matching user account.`);
        }
        return {
            id: String(doctor.id),
            user_id: String(account.id),
            full_name: doctor.full_name,
            specialty: doctor.specialty || doctor.department_name || 'General',
            department_name: doctor.department_name || doctor.specialty || 'General',
            qualification: doctor.qualification || null,
            experience_years: Number.isInteger(doctor.experience_years) ? doctor.experience_years : null,
            consultation_fee: Number(doctor.consultationFee ?? doctor.consultation_fee ?? 0),
            availability: state.availability?.[doctor.id] || doctor.availability || 'Available',
            created_at: doctor.createdAt || new Date(0).toISOString(),
            updated_at: doctor.updatedAt || new Date(0).toISOString()
        };
    });

    rows.sessions = Object.entries(state.sessions || {}).map(([token, session]) => ({
        token,
        user_id: String(session.id),
        expires_at: new Date(Number(session.expires)).toISOString(),
        created_at: new Date(0).toISOString()
    }));

    rows.appointments = (state.visits || []).map(visit => {
        const patient = patientsByUsername.get(visit.patientAccount);
        return {
            unique_id: String(visit.uniqueId),
            patient_id: patient ? String(patient.id) : null,
            patient_account: visit.patientAccount || null,
            patient_name: visit.name || patient?.fullName || 'Patient',
            doctor_id: String(visit.doctorId),
            doctor_name: visit.doctorName || doctorById.get(String(visit.doctorId))?.full_name || 'Doctor',
            department: visit.department || null,
            appointment_date: visit.date || null,
            start_time: visit.startTime || null,
            status: visit.status || 'Waiting',
            consultation_mode: visit.consultationMode || 'in-person',
            room_code: visit.room_code || null,
            demo_video_room: visit.demoVideoRoom || null,
            complaints: visit.complaints || null,
            amount: visit.amount ?? null,
            payment_status: visit.paymentStatus || 'Unpaid',
            payment_mode: visit.paymentMode || null,
            payment_method: visit.paymentMethod || null,
            transaction_id: visit.transactionId || null,
            provider_payment_id: visit.providerPaymentId || null,
            paid_at: visit.paidAt || null,
            consultation_notes: visit.consultationNotes || null,
            prescription_state: visit.prescriptionState || null,
            diagnosis: Array.isArray(visit.diagnosis) ? visit.diagnosis : [],
            prescription_complaints: visit.prescriptionComplaints || null,
            advices: Array.isArray(visit.advices) ? visit.advices : [],
            followup: visit.followup || null,
            prescription_date: visit.prescriptionDate || null,
            prescribed_by: visit.prescribedBy || null,
            created_at: visit.createdAt || new Date(0).toISOString(),
            updated_at: visit.updatedAt || new Date(0).toISOString()
        };
    });

    rows.consultations = (state.consultations || []).map(consultation => ({
        id: String(consultation.id),
        appointment_id: String(consultation.appointmentId),
        patient_id: String(consultation.patientId),
        doctor_id: String(consultation.doctorId),
        meeting_provider: consultation.meetingProvider || 'jitsi',
        meeting_room_id: consultation.meetingRoomId,
        meeting_url: consultation.meetingURL,
        scheduled_at: consultation.scheduledAt,
        scheduled_end_at: consultation.scheduledEndAt,
        duration_minutes: Number(consultation.durationMinutes),
        consultation_status: consultation.status,
        doctor_joined_at: consultation.doctorJoinedAt || null,
        patient_joined_at: consultation.patientJoinedAt || null,
        started_at: consultation.startedAt || null,
        ended_at: consultation.endedAt || null,
        created_at: consultation.createdAt,
        updated_at: consultation.updatedAt || consultation.createdAt
    }));
    rows.consultation_events = (state.consultationEvents || []).map(event => ({
        id: String(event.id),
        consultation_id: String(event.consultationId),
        appointment_id: String(event.appointmentId),
        actor_id: event.actorId || null,
        event_type: event.type,
        previous_scheduled_at: event.previousScheduledAt || null,
        scheduled_at: event.scheduledAt || null,
        created_at: event.createdAt
    }));
    rows.consultation_reminder_preferences = Object.entries(state.consultationReminderPreferences || {}).map(([userId, preference]) => ({
        user_id: String(userId),
        enabled: preference.enabled !== false,
        reminder_minutes: Number(preference.reminderMinutes || 30),
        updated_at: preference.updatedAt || new Date(0).toISOString()
    }));

    rows.prescriptions = (state.visits || [])
        .filter(visit => Array.isArray(visit.prescribedMedicines) || Array.isArray(visit.tests))
        .map(visit => {
            const patient = patientsByUsername.get(visit.patientAccount);
            return {
                id: `prescription:${visit.uniqueId}`,
                appointment_id: String(visit.uniqueId),
                patient_id: patient ? String(patient.id) : null,
                doctor_id: String(visit.doctorId),
                state: visit.prescriptionState || 'Final',
                medical_history: visit.medicalHistory || null,
                created_at: visit.createdAt
                    || (visit.prescriptionDate ? new Date(`${visit.prescriptionDate}T00:00:00.000Z`).toISOString() : new Date(0).toISOString()),
                updated_at: visit.updatedAt || new Date(0).toISOString()
            };
        });
    rows.prescription_items = (state.visits || []).flatMap(visit =>
        (visit.prescribedMedicines || []).map((item, index) => ({
            id: `prescription:${visit.uniqueId}:item:${index}`,
            prescription_id: `prescription:${visit.uniqueId}`,
            item_index: index,
            name: item.name,
            strength: item.strength || null,
            dosage: item.dosage || null,
            frequency: item.frequency || item.timing || null,
            duration: item.duration || null,
            instructions: item.instructions || null
        }))
    );
    rows.prescription_tests = (state.visits || []).flatMap(visit =>
        (visit.tests || []).map((item, index) => ({
            id: `prescription:${visit.uniqueId}:test:${index}`,
            prescription_id: `prescription:${visit.uniqueId}`,
            item_index: index,
            name: typeof item === 'string' ? item : item.name,
            instructions: typeof item === 'string' ? null : item.instructions || null
        }))
    );

    rows.health_records = Object.entries(state.health || {}).flatMap(([patientId, records]) =>
        (records || []).map(record => ({
            id: String(record.id),
            patient_id: patientId,
            measured_at: record.measured_at,
            systolic_bp: record.systolic_bp ?? null,
            diastolic_bp: record.diastolic_bp ?? null,
            pulse_bpm: record.pulse_bpm ?? null,
            glucose_mgdl: record.glucose_mgdl ?? null,
            spo2_pct: record.spo2_pct ?? null,
            temperature_c: record.temperature_c ?? null,
            height_cm: record.height_cm ?? null,
            weight_kg: record.weight_kg ?? null,
            bp_arm: record.bp_arm || null,
            bp_position: record.bp_position || null,
            bp_device: record.bp_device || null,
            measurement_source: record.measurement_source || null,
            glucose_context: record.glucose_context || null,
            heart_rate_context: record.heart_rate_context || null,
            temperature_site: record.temperature_site || null,
            context: record.context || null,
            notes: record.notes || null,
            created_at: record.createdAt || new Date(0).toISOString(),
            updated_at: record.updatedAt || new Date(0).toISOString()
        }))
    );
    rows.daily_wellness_logs = Object.entries(state.wellness || {}).flatMap(([patientId, logs]) =>
        (logs || []).map(log => ({
            id: String(log.id),
            patient_id: patientId,
            log_date: log.logDate,
            sleep_minutes: log.sleepMinutes ?? null,
            sleep_quality: log.sleepQuality || null,
            water_amount: log.waterAmount ?? null,
            water_unit: log.waterUnit || null,
            activity_type: log.activityType || null,
            activity_minutes: log.activityMinutes ?? null,
            mood: log.mood || null,
            energy_level: log.energyLevel || null,
            stress_level: log.stressLevel || null,
            appetite: log.appetite || null,
            general_health: log.generalHealth || null,
            notes: log.notes || null,
            created_at: log.createdAt || new Date(0).toISOString(),
            updated_at: log.updatedAt || new Date(0).toISOString()
        }))
    );
    rows.symptom_logs = Object.entries(state.symptoms || {}).flatMap(([patientId, symptoms]) =>
        (symptoms || []).map(symptom => ({
            id: String(symptom.id),
            patient_id: patientId,
            wellness_log_id: symptom.wellnessLogId || null,
            symptom_name: symptom.symptomName,
            other_symptom: symptom.otherSymptom || null,
            severity: symptom.severity || null,
            onset_date: symptom.onsetDate || null,
            notes: symptom.notes || null,
            created_at: symptom.createdAt || new Date(0).toISOString()
        }))
    );
    rows.lab_reports = Object.entries(state.labs || {}).flatMap(([patientId, reports]) =>
        (reports || []).map(report => ({
            id: String(report.id),
            patient_id: patientId,
            test_name: report.testName,
            result_value: report.resultValue,
            result_unit: report.resultUnit || null,
            reported_reference_range: report.referenceRange || null,
            test_date: report.testDate,
            measurement_source: report.measurementSource || null,
            notes: report.notes || null,
            attachment_path: report.attachmentPath || null,
            created_at: report.createdAt || new Date(0).toISOString(),
            updated_at: report.updatedAt || new Date(0).toISOString()
        }))
    );
    rows.wellness_reminder_preferences = Object.entries(state.wellnessReminders || {}).map(([patientId, preference]) => ({
        patient_id: patientId,
        enabled: Boolean(preference.enabled),
        reminder_time: preference.reminderTime || '20:00',
        timezone: preference.timezone || 'UTC',
        last_notified_date: preference.lastNotifiedDate || null,
        updated_at: preference.updatedAt || new Date(0).toISOString()
    }));
    rows.health_record_shares = Object.entries(state.sharing || {}).map(([patientId, enabled]) => ({
        patient_id: patientId,
        enabled: Boolean(enabled),
    }));

    rows.medicine_reminders = Object.entries(state.reminders || {}).flatMap(([patientId, reminders]) =>
        (reminders || []).map(reminder => ({
            id: splitId(reminder.id),
            patient_id: patientId,
            name: reminder.name,
            medicine_type: reminder.type || null,
            strength: reminder.strength || null,
            dosage: reminder.dosage,
            start_date: reminder.startDate,
            end_date: reminder.endDate,
            meal_instruction: reminder.mealInstruction || null,
            instructions: reminder.instruction || null,
            notes: reminder.notes || null,
            remaining_stock: reminder.stock ?? null,
            last_notified: reminder.lastNotified || null,
            source_appointment_id: reminder.sourceVisit || null,
            source_index: reminder.sourceIndex ?? null,
            created_at: reminder.createdAt || new Date(0).toISOString(),
            updated_at: reminder.updatedAt || new Date(0).toISOString()
        }))
    );
    rows.medicine_reminder_times = Object.entries(state.reminders || {}).flatMap(([, reminders]) =>
        (reminders || []).flatMap(reminder => [...new Set([reminder.time, ...(reminder.times || [])].filter(Boolean))].map(time => ({
            id: `${splitId(reminder.id)}:${time}`,
            reminder_id: splitId(reminder.id),
            reminder_time: time
        })))
    );
    rows.medicine_logs = Object.entries(state.reminders || {}).flatMap(([, reminders]) =>
        (reminders || []).flatMap(reminder => (reminder.takenDates || []).map((date, index) => ({
            id: `log:${splitId(reminder.id)}:${date}:${index}`,
            reminder_id: splitId(reminder.id),
            logged_date: date,
            reminder_time: reminder.time || '00:00',
            status: 'taken',
            notes: null,
            created_at: new Date(0).toISOString()
        })))
    );

    rows.doctor_slots = Object.entries(state.schedules || {}).flatMap(([doctorId, dates]) =>
        Object.entries(dates || {}).flatMap(([date, times]) => (times || []).map(time => ({
            id: `${doctorId}:${date}:${time}`,
            doctor_id: String(doctorId),
            slot_date: date,
            start_time: time,
            end_time: null,
            available: true,
            created_at: new Date(0).toISOString(),
            updated_at: new Date(0).toISOString()
        })))
    );
    rows.payment_intents = (state.paymentIntents || []).map(intent => ({
        id: String(intent.id),
        patient_id: String(intent.patientId),
        doctor_id: String(intent.doctorId),
        appointment_id: intent.visitId || null,
        appointment_date: intent.date,
        start_time: intent.startTime,
        complaints: intent.complaints || null,
        method: intent.method,
        provider_id: intent.providerId,
        mode: intent.mode,
        amount: Number(intent.amount),
        status: intent.status,
        invoice_number: intent.invoiceNumber || null,
        transaction_id: intent.transactionId || null,
        provider_payment_id: intent.providerPaymentId || null,
        checkout_url: intent.checkoutURL || null,
        provider_status: intent.providerStatus || null,
        failure_reason: intent.failureReason || null,
        presentation_demo: Boolean(intent.presentationDemo),
        created_at: intent.createdAt,
        expires_at: new Date(Number(intent.expiresAt)).toISOString(),
        paid_at: intent.paidAt || null
    }));
    rows.payment_sessions = (state.paymentSessions || []).map(session => ({
        id: String(session.id),
        appointment_id: String(session.appointmentId),
        patient_id: String(session.patientId),
        payment_intent_id: String(session.paymentIntentId),
        amount: Number(session.amount),
        token_hash: session.tokenHash,
        payment_reference: session.paymentReference,
        status: session.status,
        expires_at: new Date(Number(session.expiresAt)).toISOString(),
        created_at: session.createdAt,
        updated_at: session.updatedAt,
        completed_at: session.completedAt || null,
        transaction_id: session.transactionId || null
    }));
    rows.demo_wallets = (state.demoWallets || []).map(wallet => ({
        id: String(wallet.id),
        user_id: String(wallet.userId),
        virtual_balance: Number(wallet.virtualBalance),
        currency: wallet.currency || 'BDT',
        created_at: wallet.createdAt,
        updated_at: wallet.updatedAt
    }));
    rows.demo_wallet_transactions = (state.demoWalletTransactions || []).map(transaction => ({
        id: String(transaction.id),
        wallet_id: String(transaction.walletId),
        payment_session_id: transaction.paymentSessionId || null,
        appointment_id: transaction.appointmentId || null,
        transaction_reference: transaction.transactionReference,
        transaction_type: transaction.type,
        amount: Number(transaction.amount),
        balance_before: Number(transaction.balanceBefore),
        balance_after: Number(transaction.balanceAfter),
        status: transaction.status,
        created_at: transaction.createdAt
    }));
    rows.notifications = Object.entries(state.notices || {}).flatMap(([userId, notices]) =>
        (notices || []).map(notice => ({
            id: String(notice.id),
            recipient_id: userId,
            message: notice.text,
            read: Boolean(notice.read),
            created_at: notice.at
        }))
    );
    rows.doctor_catalogs = Object.entries(state.catalogs || {}).map(([doctorId, groups]) => ({
        doctor_id: String(doctorId),
        groups
    }));
    rows.consultation_messages = Object.entries(state.chats || {}).flatMap(([appointmentId, messages]) =>
        (messages || []).map((message, index) => ({
            id: `${appointmentId}:${index}`,
            appointment_id: appointmentId,
            sender_name: message.sender || 'User',
            message: message.text,
            created_at: message.at
        }))
    );

    return rows;
}

function fromRows(rows, initialState) {
    const state = {
        ...initialState,
        demoSeedV3: true,
        users: rows.users.map(row => ({
            id: row.id,
            username: row.username,
            role: row.role,
            fullName: row.full_name,
            password: row.password_hash,
            ...(row.email ? { email: row.email } : {}),
            ...(row.phone ? { phone: row.phone } : {})
        })),
        doctors: [],
        sessions: {},
        visits: [],
        health: {},
        wellness: {},
        symptoms: {},
        labs: {},
        wellnessReminders: {},
        reminders: {},
        schedules: {},
        sharing: {},
        availability: {},
        notices: {},
        paymentIntents: [],
        paymentSessions: [],
        demoWallets: [],
        demoWalletTransactions: [],
        consultations: [],
        consultationEvents: [],
        consultationReminderPreferences: {},
        catalogs: {},
        chats: {}
    };
    const patientById = new Map(rows.patients.map(row => [String(row.user_id), row]));
    for (const user of state.users) {
        const patient = patientById.get(String(user.id));
        if (patient) {
            if (patient.mrn) user.mrn = patient.mrn;
            if (patient.age !== null) user.age = patient.age;
            if (patient.gender) user.gender = patient.gender;
            if (patient.blood_group) user.bloodGroup = patient.blood_group;
            if (patient.allergies) user.allergies = patient.allergies;
        }
    }
    const userById = new Map(state.users.map(user => [String(user.id), user]));
    const doctorById = new Map();
    state.doctors = rows.doctors.map(row => {
        const doctor = {
            id: row.id,
            user_id: row.user_id,
            username: userById.get(String(row.user_id))?.username,
            full_name: row.full_name,
            specialty: row.specialty,
            department_name: row.department_name,
            qualification: row.qualification || '',
            experience_years: row.experience_years || 0,
            consultationFee: Number(row.consultation_fee)
        };
        doctorById.set(String(doctor.id), doctor);
        const user = userById.get(String(row.user_id));
        if (user) user.doctorId = doctor.id;
        if (row.availability !== 'Available') state.availability[doctor.id] = row.availability;
        return doctor;
    });
    state.sessions = Object.fromEntries(rows.sessions.map(row => [
        row.token,
        { id: row.user_id, expires: Date.parse(row.expires_at) }
    ]));

    const prescriptionByAppointment = new Map(rows.prescriptions.map(row => [String(row.appointment_id), row]));
    const itemsByPrescription = new Map();
    for (const row of rows.prescription_items) {
        const values = itemsByPrescription.get(row.prescription_id) || [];
        values[row.item_index] = {
            name: row.name,
            ...(row.strength ? { strength: row.strength } : {}),
            ...(row.dosage ? { dosage: row.dosage } : {}),
            ...(row.frequency ? { timing: row.frequency } : {}),
            ...(row.duration ? { duration: row.duration } : {}),
            ...(row.instructions ? { instructions: row.instructions } : {})
        };
        itemsByPrescription.set(row.prescription_id, values);
    }
    const testsByPrescription = new Map();
    for (const row of rows.prescription_tests) {
        const values = testsByPrescription.get(row.prescription_id) || [];
        values[row.item_index] = row.name;
        testsByPrescription.set(row.prescription_id, values);
    }
    state.visits = rows.appointments.map(row => {
        const doctor = doctorById.get(String(row.doctor_id));
        const prescription = prescriptionByAppointment.get(String(row.unique_id));
        const visit = {
            uniqueId: row.unique_id,
            name: row.patient_name,
            patientAccount: row.patient_account || '',
            doctorId: row.doctor_id,
            doctorName: row.doctor_name,
            ...(row.department ? { department: row.department } : {}),
            ...(row.appointment_date ? { date: row.appointment_date } : {}),
            ...(row.start_time ? { startTime: firstTime(row.start_time) } : {}),
            status: row.status,
            consultationMode: row.consultation_mode,
            ...(row.room_code ? { room_code: row.room_code } : {}),
            ...(row.demo_video_room ? { demoVideoRoom: row.demo_video_room } : {}),
            ...(row.complaints ? { complaints: row.complaints } : {}),
            ...(row.amount !== null ? { amount: Number(row.amount) } : {}),
            paymentStatus: row.payment_status,
            ...(row.payment_mode ? { paymentMode: row.payment_mode } : {}),
            ...(row.payment_method ? { paymentMethod: row.payment_method } : {}),
            ...(row.transaction_id ? { transactionId: row.transaction_id } : {}),
            ...(row.provider_payment_id ? { providerPaymentId: row.provider_payment_id } : {}),
            ...(row.paid_at ? { paidAt: row.paid_at } : {}),
            ...(row.consultation_notes ? { consultationNotes: row.consultation_notes } : {}),
            ...(row.prescription_state ? { prescriptionState: row.prescription_state } : {}),
            ...(row.diagnosis?.length ? { diagnosis: row.diagnosis } : {}),
            ...(row.prescription_complaints ? { prescriptionComplaints: row.prescription_complaints } : {}),
            ...(row.advices?.length ? { advices: row.advices } : {}),
            ...(row.followup ? { followup: row.followup } : {}),
            ...(row.prescription_date ? { prescriptionDate: row.prescription_date } : {}),
            ...(row.prescribed_by ? { prescribedBy: row.prescribed_by } : {})
        };
        if (prescription) {
            const prescriptionId = prescription.id;
            visit.prescriptionState = prescription.state;
            if (prescription.medical_history) visit.medicalHistory = prescription.medical_history;
            visit.prescribedMedicines = itemsByPrescription.get(prescriptionId) || [];
            visit.tests = testsByPrescription.get(prescriptionId) || [];
        }
        if (doctor && !visit.department) visit.department = doctor.specialty;
        return visit;
    });

    state.consultations = rows.consultations.map(row => ({
        id: row.id,
        appointmentId: row.appointment_id,
        patientId: row.patient_id,
        doctorId: row.doctor_id,
        meetingProvider: row.meeting_provider,
        meetingRoomId: row.meeting_room_id,
        meetingURL: row.meeting_url,
        scheduledAt: row.scheduled_at,
        scheduledEndAt: row.scheduled_end_at,
        durationMinutes: Number(row.duration_minutes),
        status: row.consultation_status,
        ...(row.doctor_joined_at ? { doctorJoinedAt: row.doctor_joined_at } : {}),
        ...(row.patient_joined_at ? { patientJoinedAt: row.patient_joined_at } : {}),
        ...(row.started_at ? { startedAt: row.started_at } : {}),
        ...(row.ended_at ? { endedAt: row.ended_at } : {}),
        createdAt: row.created_at,
        updatedAt: row.updated_at
    }));
    state.consultationEvents = rows.consultation_events.map(row => ({
        id: row.id,
        consultationId: row.consultation_id,
        appointmentId: row.appointment_id,
        ...(row.actor_id ? { actorId: row.actor_id } : {}),
        type: row.event_type,
        ...(row.previous_scheduled_at ? { previousScheduledAt: row.previous_scheduled_at } : {}),
        ...(row.scheduled_at ? { scheduledAt: row.scheduled_at } : {}),
        createdAt: row.created_at
    }));
    state.consultationReminderPreferences = Object.fromEntries(rows.consultation_reminder_preferences.map(row => [
        row.user_id,
        { enabled: row.enabled, reminderMinutes: Number(row.reminder_minutes), updatedAt: row.updated_at }
    ]));

    for (const row of rows.health_records) {
        (state.health[row.patient_id] ||= []).push({
            id: row.id,
            measured_at: row.measured_at,
            systolic_bp: row.systolic_bp,
            diastolic_bp: row.diastolic_bp,
            pulse_bpm: row.pulse_bpm,
            glucose_mgdl: row.glucose_mgdl,
            spo2_pct: row.spo2_pct,
            temperature_c: row.temperature_c,
            height_cm: row.height_cm,
            weight_kg: row.weight_kg,
            bp_arm: row.bp_arm || 'Not specified',
            bp_position: row.bp_position || 'Not specified',
            bp_device: row.bp_device || 'Not specified',
            measurement_source: row.measurement_source || 'Not specified',
            glucose_context: row.glucose_context || 'Not specified',
            heart_rate_context: row.heart_rate_context || 'Not specified',
            temperature_site: row.temperature_site || 'Not specified',
            context: row.context || 'Not specified',
            notes: row.notes || ''
        });
    }
    for (const row of rows.daily_wellness_logs) {
        (state.wellness[row.patient_id] ||= []).push({
            id: row.id,
            logDate: row.log_date,
            sleepMinutes: row.sleep_minutes,
            sleepQuality: row.sleep_quality || '',
            waterAmount: row.water_amount === null ? null : Number(row.water_amount),
            waterUnit: row.water_unit || '',
            activityType: row.activity_type || '',
            activityMinutes: row.activity_minutes,
            mood: row.mood || '',
            energyLevel: row.energy_level || '',
            stressLevel: row.stress_level || '',
            appetite: row.appetite || '',
            generalHealth: row.general_health || '',
            notes: row.notes || '',
            createdAt: row.created_at,
            updatedAt: row.updated_at
        });
    }
    for (const row of rows.symptom_logs) {
        (state.symptoms[row.patient_id] ||= []).push({
            id: row.id,
            wellnessLogId: row.wellness_log_id || null,
            symptomName: row.symptom_name,
            otherSymptom: row.other_symptom || '',
            severity: row.severity || '',
            onsetDate: row.onset_date || '',
            notes: row.notes || '',
            createdAt: row.created_at
        });
    }
    for (const row of rows.lab_reports) {
        (state.labs[row.patient_id] ||= []).push({
            id: row.id,
            testName: row.test_name,
            resultValue: row.result_value,
            resultUnit: row.result_unit || '',
            referenceRange: row.reported_reference_range || '',
            testDate: row.test_date,
            measurementSource: row.measurement_source || '',
            notes: row.notes || '',
            attachmentPath: row.attachment_path || '',
            createdAt: row.created_at,
            updatedAt: row.updated_at
        });
    }
    for (const row of rows.wellness_reminder_preferences) {
        state.wellnessReminders[row.patient_id] = {
            enabled: row.enabled,
            reminderTime: firstTime(row.reminder_time),
            timezone: row.timezone,
            lastNotifiedDate: row.last_notified_date || '',
            updatedAt: row.updated_at
        };
    }
    for (const row of rows.health_record_shares) state.sharing[row.patient_id] = row.enabled;

    const timesByReminder = new Map();
    for (const row of rows.medicine_reminder_times) {
        const values = timesByReminder.get(row.reminder_id) || [];
        values.push(firstTime(row.reminder_time));
        timesByReminder.set(row.reminder_id, values);
    }
    const logsByReminder = new Map();
    for (const row of rows.medicine_logs) {
        const values = logsByReminder.get(row.reminder_id) || [];
        if (row.status === 'taken') values.push(row.logged_date);
        logsByReminder.set(row.reminder_id, values);
    }
    for (const row of rows.medicine_reminders) {
        const times = timesByReminder.get(String(row.id)) || [];
        (state.reminders[row.patient_id] ||= []).push({
            id: /^\d+$/.test(row.id) ? Number(row.id) : row.id,
            name: row.name,
            ...(row.medicine_type ? { type: row.medicine_type } : {}),
            ...(row.strength ? { strength: row.strength } : {}),
            dosage: row.dosage,
            time: times[0] || '09:00',
            ...(times.length > 1 ? { times } : {}),
            startDate: row.start_date,
            endDate: row.end_date,
            ...(row.meal_instruction ? { mealInstruction: row.meal_instruction } : {}),
            ...(row.instructions ? { instruction: row.instructions } : {}),
            ...(row.notes ? { notes: row.notes } : {}),
            ...(row.remaining_stock !== null ? { stock: row.remaining_stock } : {}),
            takenDates: [...new Set(logsByReminder.get(String(row.id)) || [])],
            lastNotified: row.last_notified || '',
            ...(row.source_appointment_id ? { sourceVisit: row.source_appointment_id } : {}),
            ...(row.source_index !== null ? { sourceIndex: row.source_index } : {})
        });
    }
    for (const row of rows.doctor_slots) {
        const dates = state.schedules[row.doctor_id] ||= {};
        (dates[row.slot_date] ||= []).push(firstTime(row.start_time));
    }
    for (const row of rows.payment_intents) {
        state.paymentIntents.push({
            id: row.id,
            patientId: row.patient_id,
            doctorId: row.doctor_id,
            ...(row.appointment_id ? { visitId: row.appointment_id } : {}),
            date: row.appointment_date,
            startTime: firstTime(row.start_time),
            complaints: row.complaints || '',
            method: row.method,
            providerId: row.provider_id,
            mode: row.mode,
            amount: Number(row.amount),
            status: row.status,
            ...(row.invoice_number ? { invoiceNumber: row.invoice_number } : {}),
            ...(row.transaction_id ? { transactionId: row.transaction_id } : {}),
            ...(row.provider_payment_id ? { providerPaymentId: row.provider_payment_id } : {}),
            ...(row.checkout_url ? { checkoutURL: row.checkout_url } : {}),
            ...(row.provider_status ? { providerStatus: row.provider_status } : {}),
            ...(row.failure_reason ? { failureReason: row.failure_reason } : {}),
            presentationDemo: Boolean(row.presentation_demo),
            createdAt: row.created_at,
            expiresAt: Date.parse(row.expires_at),
            ...(row.paid_at ? { paidAt: row.paid_at } : {})
        });
    }
    state.paymentSessions = rows.payment_sessions.map(row => ({
        id: row.id,
        appointmentId: row.appointment_id,
        patientId: row.patient_id,
        paymentIntentId: row.payment_intent_id,
        amount: Number(row.amount),
        tokenHash: row.token_hash,
        paymentReference: row.payment_reference,
        status: row.status,
        expiresAt: Date.parse(row.expires_at),
        createdAt: row.created_at,
        updatedAt: row.updated_at,
        ...(row.completed_at ? { completedAt: row.completed_at } : {}),
        ...(row.transaction_id ? { transactionId: row.transaction_id } : {})
    }));
    state.demoWallets = rows.demo_wallets.map(row => ({
        id: row.id,
        userId: row.user_id,
        virtualBalance: Number(row.virtual_balance),
        currency: row.currency,
        createdAt: row.created_at,
        updatedAt: row.updated_at
    }));
    state.demoWalletTransactions = rows.demo_wallet_transactions.map(row => ({
        id: row.id,
        walletId: row.wallet_id,
        paymentSessionId: row.payment_session_id,
        appointmentId: row.appointment_id,
        transactionReference: row.transaction_reference,
        type: row.transaction_type,
        amount: Number(row.amount),
        balanceBefore: Number(row.balance_before),
        balanceAfter: Number(row.balance_after),
        status: row.status,
        createdAt: row.created_at
    }));
    for (const row of rows.notifications) {
        (state.notices[row.recipient_id] ||= []).push({
            id: row.id,
            text: row.message,
            at: row.created_at,
            read: row.read
        });
    }
    for (const row of rows.doctor_catalogs) state.catalogs[row.doctor_id] = row.groups;
    for (const row of rows.consultation_messages) {
        (state.chats[row.appointment_id] ||= []).push({
            text: row.message,
            sender: row.sender_name,
            at: row.created_at
        });
    }
    return state;
}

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
            async healthCheck() {
                await this.read();
                return true;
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
    if (parsedUrl.username || parsedUrl.password || parsedUrl.search || parsedUrl.hash) {
        throw new Error('SUPABASE_URL must be a plain project API URL without credentials, query parameters, or fragments.');
    }
    if (parsedUrl.port && !localHost) {
        throw new Error('SUPABASE_URL must be the Supabase HTTPS Project URL, not a database connection string.');
    }

    let lastRows = emptyRows();

    async function request(table, method, query = '', payload) {
        const startedAt = Date.now();
        let attempt = 0;
        while (true) {
            attempt += 1;
            let response;
            try {
                response = await fetchImpl(`${projectUrl}/rest/v1/${table}${query}`, {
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
                    signal: AbortSignal.timeout(SUPABASE_REQUEST_TIMEOUT_MS)
                });
            } catch (cause) {
                const code = safeNetworkCode(cause);
                const category = cause?.name === 'TimeoutError' ? 'timeout' : 'network';
                if (method === 'GET' && attempt <= MAX_READ_RETRIES && isRetryableFetchError(cause)) {
                    logRequestDiagnostic('medicare_supabase_read_retry', {
                        operation: method, table, attempt, durationMs: Date.now() - startedAt, category, code
                    });
                    await retryDelay(attempt);
                    continue;
                }
                const durationMs = Date.now() - startedAt;
                const details = {
                    operation: method, table, category, durationMs, attempts: attempt,
                    retryable: isRetryableFetchError(cause),
                    ...(code ? { code } : {})
                };
                logRequestDiagnostic('medicare_supabase_request_failed', {
                    ...details, attempt
                });
                throw diagnosticError(
                    `Unable to reach Supabase PostgREST for table "${table}"; check the network and SUPABASE_URL.`,
                    details
                );
            }
            if (!response.ok) {
                let code;
                try {
                    const body = await response.json();
                    code = safePostgrestCode(body?.code);
                } catch {
                    // The HTTP status still provides a useful diagnostic when PostgREST returns no JSON.
                }
                if (method === 'GET' && attempt <= MAX_READ_RETRIES && isRetryableStatus(response.status)) {
                    logRequestDiagnostic('medicare_supabase_read_retry', {
                        operation: method, table, attempt, durationMs: Date.now() - startedAt,
                        httpStatus: response.status, code, category: 'http'
                    });
                    await retryDelay(attempt);
                    continue;
                }
                const category = response.status === 404 || code === 'PGRST204' || code === 'PGRST205'
                    ? 'schema'
                    : response.status === 401 || response.status === 403 || code === '42501'
                        ? 'permissions'
                        : 'http';
                const guidance = response.status === 404
                    ? ` Table "public.${table}" is missing or not yet in the PostgREST schema cache; apply supabase/setup.sql and allow the schema cache to reload.`
                    : response.status === 401 || response.status === 403 || code === '42501'
                        ? ' Verify the server-only SUPABASE_SERVICE_ROLE_KEY and service_role table/schema permissions.'
                        : ' Apply supabase/setup.sql and verify the project URL and service-role key.';
                const durationMs = Date.now() - startedAt;
                const error = diagnosticError(
                    `Supabase ${method} ${table} failed (HTTP ${response.status}${code ? `, ${code}` : ''}).${guidance}`,
                    {
                        operation: method,
                        table,
                        category,
                        httpStatus: response.status,
                        durationMs,
                        attempts: attempt,
                        retryable: isRetryableStatus(response.status),
                        ...(code ? { code } : {})
                    }
                );
                logRequestDiagnostic('medicare_supabase_request_failed', {
                    ...error.databaseDiagnostic, attempt
                });
                if (response.status === 409) error.status = 409;
                throw error;
            }
            if (method === 'GET') {
                try {
                    const result = await response.json();
                    if (!Array.isArray(result)) throw new Error('Expected an array response.');
                    const durationMs = Date.now() - startedAt;
                    if (durationMs >= 1000) {
                        logRequestDiagnostic('medicare_supabase_request_slow', {
                            operation: method, table, attempt, durationMs
                        });
                    }
                    return result;
                } catch {
                    const durationMs = Date.now() - startedAt;
                    throw diagnosticError(
                        `Supabase returned an invalid response for table "${table}".`,
                        { operation: method, table, category: 'invalid_response', durationMs, attempts: attempt }
                    );
                }
            }
            const durationMs = Date.now() - startedAt;
            if (durationMs >= 1000) {
                logRequestDiagnostic('medicare_supabase_request_slow', {
                    operation: method, table, attempt, durationMs
                });
            }
            return null;
        }
    }

    async function readTable(name) {
        const allRows = [];
        const columns = name === 'users'
            ? 'id,username,role,full_name,password_hash,email,phone,created_at,updated_at'
            : '*';
        for (let offset = 0; ; offset += 1000) {
            const page = await request(
                name,
                'GET',
                `?select=${columns}&limit=1000${offset ? `&offset=${offset}` : ''}`
            );
            allRows.push(...page);
            if (page.length < 1000) return allRows;
        }
    }

    async function rpc(name, payload) {
        let response;
        try {
            response = await fetchImpl(`${projectUrl}/rest/v1/rpc/${name}`, {
                method: 'POST',
                headers: {
                    apikey: serviceRoleKey,
                    Authorization: `Bearer ${serviceRoleKey}`,
                    Accept: 'application/json',
                    'Content-Type': 'application/json'
                },
                body: JSON.stringify(payload),
                signal: AbortSignal.timeout(SUPABASE_REQUEST_TIMEOUT_MS)
            });
        } catch (cause) {
            const code = safeNetworkCode(cause);
            throw diagnosticError(
                `Unable to reach Supabase RPC "${name}"; check the network and SUPABASE_URL.`,
                {
                    operation: 'RPC',
                    table: name,
                    category: cause?.name === 'TimeoutError' ? 'timeout' : 'network',
                    ...(code ? { code } : {})
                }
            );
        }
        if (!response.ok) {
            let detail = '';
            let databaseCode = '';
            try {
                const body = await response.json();
                if (typeof body?.code === 'string' && /^[A-Z0-9]+$/.test(body.code)) {
                    detail = ` (${body.code})`;
                    databaseCode = body.code;
                }
            } catch {
                // Preserve the HTTP status when PostgREST returns no JSON body.
            }
            const code = detail.match(/[A-Z0-9]+/)?.[0];
            const error = diagnosticError(
                `Supabase RPC ${name} failed (HTTP ${response.status}${detail}). Verify the required Supabase migration and service_role function permissions.`,
                {
                    operation: 'RPC',
                    table: name,
                    category: code === '42501' || response.status === 401 || response.status === 403
                        ? 'permissions'
                        : 'rpc',
                    httpStatus: response.status,
                    ...(code ? { code } : {})
                }
            );
            if (databaseCode === '23505') error.status = 409;
            throw error;
        }
        try {
            return await response.json();
        } catch {
            throw diagnosticError(
                `Supabase RPC "${name}" returned an invalid response.`,
                { operation: 'RPC', table: name, category: 'invalid_response' }
            );
        }
    }

    async function read() {
        const results = [['users', await readTable('users')]];
        const remainingTables = TABLES.filter(table => table.name !== 'users');
        for (let offset = 0; offset < remainingTables.length; offset += 4) {
            const batch = await Promise.all(remainingTables.slice(offset, offset + 4).map(async table => [
                table.name,
                await readTable(table.name)
            ]));
            results.push(...batch);
        }
        lastRows = Object.fromEntries(results);
        if (TABLES.every(table => lastRows[table.name].length === 0)) return null;
        return fromRows(lastRows, {});
    }

    function filteredQuery(filters, select = '*') {
        const params = new URLSearchParams({ select, limit: '1' });
        for (const [column, value] of Object.entries(filters)) {
            params.set(column, Array.isArray(value)
                ? `${value[0]}.${value[1]}`
                : `eq.${value}`);
        }
        return `?${params.toString()}`;
    }

    async function hydrateAuthUser(row) {
        if (!row) return null;
        const user = {
            id: String(row.id),
            username: row.username,
            role: row.role,
            fullName: row.full_name,
            password: row.password_hash,
            email: row.email || '',
            phone: row.phone || ''
        };
        if (row.role === 'patient') {
            const patients = await request(
                'patients',
                'GET',
                filteredQuery({ user_id: row.id }, 'mrn,age,gender,blood_group,allergies')
            );
            const patient = patients[0];
            if (patient) {
                user.mrn = patient.mrn || '';
                user.age = patient.age;
                user.gender = patient.gender || '';
                user.bloodGroup = patient.blood_group || '';
                user.allergies = patient.allergies || '';
            }
        } else if (row.role === 'doctor') {
            const doctors = await request(
                'doctors',
                'GET',
                filteredQuery({ user_id: row.id }, 'id')
            );
            if (doctors[0]) user.doctorId = doctors[0].id;
        }
        return user;
    }

    async function findAuthUserByIdentifier(identifier, role) {
        for (const column of ['username', 'email', 'phone']) {
            const filters = { [column]: identifier };
            if (role) filters.role = role;
            const users = await request(
                'users',
                'GET',
                filteredQuery(filters, 'id,username,role,full_name,password_hash,email,phone')
            );
            if (users[0]) return hydrateAuthUser(users[0]);
        }
        return null;
    }

    async function findAuthUserById(id) {
        const users = await request(
            'users',
            'GET',
            filteredQuery(
                { id },
                'id,username,role,full_name,password_hash,email,phone'
            )
        );
        return hydrateAuthUser(users[0]);
    }

    async function findAuthSession(tokenHash, legacyToken = tokenHash) {
        const readSession = async token => {
            const rows = await request(
                'sessions',
                'GET',
                filteredQuery({
                    token,
                    expires_at: ['gt', new Date().toISOString()]
                }, 'token,user_id,expires_at')
            );
            if (!rows[0]) return null;
            const expires = Date.parse(rows[0].expires_at);
            return Number.isFinite(expires)
                ? { token: rows[0].token, id: String(rows[0].user_id), expires }
                : null;
        };
        return await readSession(tokenHash) || (
            legacyToken !== tokenHash ? await readSession(legacyToken) : null
        );
    }

    async function createAuthSession(tokenHash, userId, expiresAt) {
        await request('sessions', 'POST', '?on_conflict=token', [{
            token: tokenHash,
            user_id: String(userId),
            expires_at: expiresAt
        }]);
    }

    async function deleteAuthSession(tokenHash, legacyToken = tokenHash) {
        await request(
            'sessions',
            'DELETE',
            `?token=eq.${encodeURIComponent(tokenHash)}`
        );
        if (legacyToken !== tokenHash) {
            await request(
                'sessions',
                'DELETE',
                `?token=eq.${encodeURIComponent(legacyToken)}`
            );
        }
    }

    async function deleteOtherAuthSessions(userId, keepToken) {
        const params = new URLSearchParams({
            user_id: `eq.${userId}`,
            token: `neq.${keepToken}`
        });
        await request('sessions', 'DELETE', `?${params.toString()}`);
    }

    async function registerPatientAccount(account) {
        const result = await rpc('register_patient_account', {
            p_user_id: String(account.id),
            p_username: account.username,
            p_full_name: account.fullName,
            p_password_hash: account.password,
            p_email: account.email,
            p_phone: account.phone || null,
            p_mrn: account.mrn,
            p_age: account.age ?? null,
            p_gender: account.gender || null,
            p_blood_group: account.bloodGroup || null,
            p_allergies: account.allergies || null,
            p_session_token: account.sessionToken,
            p_session_expires_at: account.sessionExpiresAt
        });
        if (
            result?.user_id !== String(account.id)
            || result?.patient_user_id !== String(account.id)
            || result?.session_created !== true
        ) {
            throw diagnosticError(
                'Supabase did not confirm the patient account, profile, and session transaction.',
                { operation: 'RPC', table: 'register_patient_account', category: 'invalid_response' }
            );
        }
        return result;
    }

    async function save(state) {
        const nextRows = toRows(state);
        for (const table of DELETE_ORDER) {
            const nextKeys = new Set(nextRows[table.name].map(row => keyOf(table, row)));
            for (const previous of lastRows[table.name]) {
                const key = keyOf(table, previous);
                if (!nextKeys.has(key)) {
                    await request(
                        table.name,
                        'DELETE',
                        `?${encodeURIComponent(table.key)}=eq.${encodeURIComponent(key)}`
                    );
                }
            }
        }
        for (const table of UPSERT_ORDER) {
            const previousByKey = new Map(lastRows[table.name].map(row => [keyOf(table, row), row]));
            const changed = nextRows[table.name].filter(row => !equal(previousByKey.get(keyOf(table, row)), row));
            if (changed.length) {
                await request(
                    table.name,
                    'POST',
                    `?on_conflict=${encodeURIComponent(table.key)}`,
                    changed
                );
            }
        }
        lastRows = nextRows;
    }

    function planMerge(state) {
        const incomingRows = toRows(state);
        const inserts = emptyRows();
        for (const table of UPSERT_ORDER) {
            const existingByKey = new Map(lastRows[table.name].map(row => [keyOf(table, row), row]));
            for (const incoming of incomingRows[table.name]) {
                const key = keyOf(table, incoming);
                const existing = existingByKey.get(key);
                if (!existing) {
                    inserts[table.name].push(incoming);
                    continue;
                }
                const matching = Object.entries(incoming).every(([column, value]) =>
                    ignoredMigrationKeys.has(column) || sameValue(column, existing[column], value)
                );
                if (!matching) {
                    throw new Error(`Migration stopped because ${table.name} already contains different data for identifier "${key}".`);
                }
            }
        }
        return inserts;
    }

    async function merge(state) {
        const inserts = planMerge(state);
        for (const table of UPSERT_ORDER) {
            const missing = inserts[table.name];
            if (missing.length) {
                await request(table.name, 'POST', `?on_conflict=${encodeURIComponent(table.key)}`, missing);
                lastRows[table.name].push(...missing);
            }
        }
    }

    return {
        mode,
        read,
        async load(initialState) {
            const current = await read();
            return current || initialState;
        },
        async healthCheck() {
            await request('users', 'GET', '?select=id&limit=1');
            return true;
        },
        findAuthUserByIdentifier,
        findAuthUserById,
        findAuthSession,
        createAuthSession,
        deleteAuthSession,
        deleteOtherAuthSessions,
        registerPatientAccount,
        save,
        merge,
        rpc,
        validateMerge(state) {
            planMerge(state);
        }
    };
}

module.exports = { createStorage, toRows, fromRows };
