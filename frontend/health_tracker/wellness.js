requireRole('patient');

const api = (path, method = 'GET', body) => A.apiFetch(path, {
    method,
    ...(body === undefined ? {} : { body: JSON.stringify(body) })
});
const wellnessForm = $('wellnessForm');
const labForm = $('labForm');
const historyPageSize = 20;
const symptomLabels = ['Headache', 'Fever', 'Cough', 'Sore throat', 'Fatigue', 'Dizziness', 'Nausea', 'Body ache', 'Stomach discomfort', 'Runny nose', 'Other', 'No symptoms'];

let wellnessRows = [];
let symptomRows = [];
let labRows = [];
let clinicalRows = [];
let summary = null;
let reminderPreference = null;
let editingWellnessId = null;
let editingLabId = null;
let editingSymptomId = null;
let historyPage = 1;
let trendDays = 7;
let customTrendRange = null;

const trackerToday = () => {
    const parts = new Intl.DateTimeFormat('en-GB', {
        timeZone: 'Asia/Dhaka',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit'
    }).formatToParts(new Date());
    const values = Object.fromEntries(parts.map(part => [part.type, part.value]));
    return `${values.year}-${values.month}-${values.day}`;
};
const localInputTimeZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Dhaka';
const showTab = name => {
    document.querySelectorAll('[data-health-tab]').forEach(button => {
        const selected = button.dataset.healthTab === name;
        button.setAttribute('aria-selected', String(selected));
        button.tabIndex = selected ? 0 : -1;
    });
    document.querySelectorAll('[data-health-panel]').forEach(panel => {
        panel.hidden = panel.dataset.healthPanel !== name;
    });
};

function setStatus(id, message, isError = false) {
    const element = $(id);
    element.textContent = message;
    element.classList.toggle('error', isError);
}

function resetForm(form) {
    HTMLFormElement.prototype.reset.call(form);
}

function dateMinusDays(date, amount) {
    const value = new Date(`${date}T12:00:00Z`);
    value.setUTCDate(value.getUTCDate() - amount);
    return value.toISOString().slice(0, 10);
}

function currentTrendRange() {
    if (customTrendRange) return customTrendRange;
    const to = trackerToday();
    return { from: dateMinusDays(to, trendDays - 1), to };
}

function parseWellnessForm() {
    const data = new FormData(wellnessForm);
    const hoursText = String(data.get('sleepHours') || '');
    const minutesText = String(data.get('sleepMinutes') || '');
    const sleepMinutes = hoursText === '' && minutesText === ''
        ? null
        : (hoursText === '' ? 0 : Number(hoursText) * 60) + (minutesText === '' ? 0 : Number(minutesText));
    const waterText = String(data.get('waterAmount') || '');
    const symptoms = [...wellnessForm.querySelectorAll('[name="symptomName"]:checked')].map(input => ({
        symptomName: input.value,
        otherSymptom: input.value === 'Other' ? String(data.get('otherSymptom') || '') : '',
        severity: input.value === 'No symptoms' ? '' : String(data.get('symptomSeverity') || ''),
        onsetDate: input.value === 'No symptoms' ? '' : String(data.get('symptomOnsetDate') || ''),
        notes: input.value === 'No symptoms' ? '' : String(data.get('symptomNotes') || '')
    }));
    return {
        logDate: String(data.get('logDate') || ''),
        sleepMinutes,
        sleepQuality: String(data.get('sleepQuality') || ''),
        waterAmount: waterText === '' ? null : Number(waterText),
        waterUnit: waterText === '' ? '' : String(data.get('waterUnit') || ''),
        activityType: String(data.get('activityType') || ''),
        activityMinutes: emptyNumber(data.get('activityMinutes')),
        mood: String(data.get('mood') || ''),
        energyLevel: String(data.get('energyLevel') || ''),
        stressLevel: String(data.get('stressLevel') || ''),
        appetite: String(data.get('appetite') || ''),
        generalHealth: String(data.get('generalHealth') || ''),
        notes: String(data.get('notes') || ''),
        symptoms
    };
}

function emptyNumber(value) {
    return value === '' || value === null ? null : Number(value);
}

function fillWellnessForm(record, linkedSymptoms = []) {
    resetForm(wellnessForm);
    editingWellnessId = record?.id || null;
    wellnessForm.elements.logDate.value = record?.logDate || trackerToday();
    if (record?.sleepMinutes !== null && record?.sleepMinutes !== undefined) {
        wellnessForm.elements.sleepHours.value = Math.floor(record.sleepMinutes / 60);
        wellnessForm.elements.sleepMinutes.value = record.sleepMinutes % 60;
    }
    for (const [field, key] of [
        ['sleepQuality', 'sleepQuality'], ['waterAmount', 'waterAmount'], ['waterUnit', 'waterUnit'],
        ['activityType', 'activityType'], ['activityMinutes', 'activityMinutes'], ['mood', 'mood'],
        ['energyLevel', 'energyLevel'], ['stressLevel', 'stressLevel'], ['appetite', 'appetite'],
        ['generalHealth', 'generalHealth'], ['notes', 'notes']
    ]) {
        wellnessForm.elements[field].value = record?.[key] ?? '';
    }
    wellnessForm.elements.otherSymptom.value = linkedSymptoms.find(item => item.symptomName === 'Other')?.otherSymptom || '';
    const symptom = linkedSymptoms.find(item => item.symptomName !== 'No symptoms');
    wellnessForm.elements.symptomSeverity.value = symptom?.severity || '';
    wellnessForm.elements.symptomOnsetDate.value = symptom?.onsetDate || '';
    wellnessForm.elements.symptomNotes.value = symptom?.notes || '';
    const selected = new Set(linkedSymptoms.map(item => item.symptomName));
    wellnessForm.querySelectorAll('[name="symptomName"]').forEach(input => {
        input.checked = selected.has(input.value);
    });
    $('wellnessSaveButton').textContent = editingWellnessId ? 'Update check-in' : 'Save check-in';
}

function setTabAndFocus(name) {
    showTab(name);
    $(`tab-button-${name}`).focus();
    document.querySelector(`#tab-${name} h2`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
}

function renderOverview() {
    if (!summary) return;
    const current = summary.today;
    const latest = summary.latestWellness;
    const clinical = summary.latestMeasurement;
    const readings = clinical
        ? [
            clinical.systolic_bp != null && clinical.diastolic_bp != null ? `BP ${clinical.systolic_bp}/${clinical.diastolic_bp} mmHg` : '',
            clinical.pulse_bpm != null ? `Heart rate ${clinical.pulse_bpm} bpm` : '',
            clinical.glucose_mgdl != null ? `Glucose ${clinical.glucose_mgdl} mg/dL` : '',
            clinical.spo2_pct != null ? `SpO₂ ${clinical.spo2_pct}%` : '',
            clinical.temperature_c != null ? `Temperature ${clinical.temperature_c} °C` : '',
            clinical.weight_kg != null ? `Weight ${clinical.weight_kg} kg` : '',
            clinical.height_cm != null ? `Height ${clinical.height_cm} cm` : ''
        ].filter(Boolean).join(' · ')
        : 'Not recorded';
    const symptoms = (summary.recentSymptoms || []).map(item => item.symptomName === 'Other'
        ? `Other: ${item.otherSymptom}` : item.symptomName).join(', ') || 'Not recorded';
    const cards = [
        ['Today’s check-in', summary.checkInCompleted ? 'Completed' : 'Not recorded', summary.date],
        ['Latest sleep duration', latest?.sleepMinutes == null ? 'Not recorded' : `${(latest.sleepMinutes / 60).toFixed(1)} hours`, latest?.logDate || ''],
        ['Latest mood', latest?.mood || 'Not recorded', latest?.logDate || ''],
        ['Latest energy level', latest?.energyLevel || 'Not recorded', latest?.logDate || ''],
        ['Recent symptoms', symptoms, 'Self-reported'],
        ['Latest clinical measurements', readings, clinical ? `Measured ${new Date(clinical.measured_at).toLocaleString()}` : 'Not recorded'],
        ['Upcoming consultation', summary.upcomingConsultation
            ? `${summary.upcomingConsultation.doctorName} · ${summary.upcomingConsultation.date} ${summary.upcomingConsultation.startTime || ''}`
            : 'Not recorded', '']
    ];
    $('todayStatus').textContent = summary.checkInCompleted
        ? '✓ Today’s check-in is saved'
        : 'Your check-in is optional';
    $('wellnessSummary').innerHTML = cards.map(([label, value, note]) => `
        <article class="health-card">
            <span>${esc(label)}</span><strong>${esc(value)}</strong><small>${esc(note || '')}</small>
        </article>`).join('');
}

function renderLabHistory() {
    $('labHistory').innerHTML = labRows.slice().sort((a, b) => b.testDate.localeCompare(a.testDate)).map(report => `
        <article class="history-record">
            <div class="record-heading"><span class="record-tag lab-tag">Laboratory report</span><strong>${esc(report.testName)}</strong><time>${esc(report.testDate)}</time></div>
            <p><b>Result:</b> ${esc(report.resultValue)} ${esc(report.resultUnit)}</p>
            <p><b>Report reference range:</b> ${esc(report.referenceRange || 'Not recorded')}</p>
            <p class="muted">${esc(report.measurementSource || 'Source not recorded')}${report.notes ? ` · ${esc(report.notes)}` : ''}</p>
            <div class="actions"><button type="button" class="secondary" data-health-action="edit-lab" data-id="${esc(report.id)}">Edit</button><button type="button" class="secondary" data-health-action="delete-lab" data-id="${esc(report.id)}">Delete</button></div>
        </article>`).join('') || '<p class="muted">No laboratory reports recorded.</p>';
}

function buildHistoryRecords() {
    const wellness = wellnessRows.map(record => ({
        type: 'wellness',
        id: record.id,
        date: record.logDate,
        title: 'Daily wellness',
        detail: [
            record.sleepMinutes == null ? '' : `Sleep ${(record.sleepMinutes / 60).toFixed(1)} hours`,
            record.sleepQuality ? `Sleep quality ${record.sleepQuality}` : '',
            record.waterAmount == null ? '' : `Water ${record.waterAmount} ${record.waterUnit}`,
            record.activityType ? `Activity ${record.activityType}${record.activityMinutes == null ? '' : ` for ${record.activityMinutes} minutes`}` : '',
            record.mood ? `Mood ${record.mood}` : '',
            record.energyLevel ? `Energy ${record.energyLevel}` : '',
            record.stressLevel ? `Stress ${record.stressLevel}` : '',
            record.appetite ? `Appetite ${record.appetite}` : '',
            record.generalHealth || '',
            ...symptomRows.filter(item => item.wellnessLogId === record.id).map(item =>
                item.symptomName === 'Other' ? `Symptom: ${item.otherSymptom}` : `Symptom: ${item.symptomName}`)
        ].filter(Boolean).join(' · '),
        notes: record.notes || ''
    }));
    const clinical = clinicalRows.map(record => ({
        type: 'clinical',
        id: record.id,
        date: record.measured_at.slice(0, 10),
        title: 'Clinical measurement',
        detail: [
            record.systolic_bp != null && record.diastolic_bp != null ? `BP ${record.systolic_bp}/${record.diastolic_bp} mmHg` : '',
            record.pulse_bpm == null ? '' : `Heart rate ${record.pulse_bpm} bpm`,
            record.glucose_mgdl == null ? '' : `Glucose ${record.glucose_mgdl} mg/dL`,
            record.spo2_pct == null ? '' : `Oxygen ${record.spo2_pct}%`,
            record.temperature_c == null ? '' : `Temperature ${record.temperature_c} °C`,
            record.weight_kg == null ? '' : `Weight ${record.weight_kg} kg`,
            record.height_cm == null ? '' : `Height ${record.height_cm} cm`
        ].filter(Boolean).join(' · '),
        source: record.measurement_source || 'Not specified',
        notes: record.notes || ''
    }));
    const symptoms = symptomRows.map(record => ({
        type: 'symptom',
        id: record.id,
        date: record.onsetDate || record.createdAt.slice(0, 10),
        title: record.symptomName === 'Other' ? `Symptom: ${record.otherSymptom}` : `Symptom: ${record.symptomName}`,
        detail: [record.severity ? `Self-reported ${record.severity}` : '', record.notes || ''].filter(Boolean).join(' · '),
        source: 'Self-reported'
    }));
    const labs = labRows.map(record => ({
        type: 'lab',
        id: record.id,
        date: record.testDate,
        title: `Laboratory: ${record.testName}`,
        detail: `Result ${record.resultValue}${record.resultUnit ? ` ${record.resultUnit}` : ''} · Reported reference: ${record.referenceRange || 'Not recorded'}`,
        source: record.measurementSource || 'Source not recorded',
        notes: record.notes || ''
    }));
    return [...wellness, ...clinical, ...symptoms, ...labs].sort((a, b) =>
        b.date.localeCompare(a.date) || b.type.localeCompare(a.type)
    );
}

function renderUnifiedHistory() {
    const query = $('historySearch').value.trim().toLowerCase();
    const type = $('historyType').value;
    const from = $('historyFrom').value;
    const to = $('historyTo').value;
    const all = buildHistoryRecords();
    const filtered = all.filter(record =>
        (type === 'all' || record.type === type)
        && (!from || record.date >= from)
        && (!to || record.date <= to)
        && `${record.date} ${record.title} ${record.detail} ${record.source || ''} ${record.notes || ''}`.toLowerCase().includes(query)
    );
    const visible = filtered.slice(0, historyPage * historyPageSize);
    $('historyCount').textContent = `${visible.length} of ${filtered.length} records`;
    $('historyMore').hidden = visible.length >= filtered.length;
    $('history').innerHTML = visible.map(record => {
        const edit = record.type === 'wellness' || record.type === 'clinical' || record.type === 'lab' || record.type === 'symptom';
        const actionNames = {
            wellness: ['edit-wellness', 'delete-wellness'],
            clinical: ['edit-clinical', 'delete-clinical'],
            lab: ['edit-lab', 'delete-lab'],
            symptom: ['edit-symptom', 'delete-symptom']
        };
        const [editAction, deleteAction] = actionNames[record.type] || [];
        return `<article class="history-record" data-record-type="${esc(record.type)}">
            <div class="record-heading"><span class="record-tag ${esc(record.type)}-tag">${esc(record.title)}</span><time>${esc(record.date)}</time></div>
            <p>${esc(record.detail || 'No additional values recorded.')}</p>
            ${record.source ? `<p class="muted">Source: ${esc(record.source)}</p>` : ''}
            ${record.notes ? `<p class="muted">${esc(record.notes)}</p>` : ''}
            ${edit ? `<div class="actions"><button type="button" class="secondary" data-health-action="${editAction}" data-id="${esc(record.id)}" ${record.type === 'clinical' ? `data-edit="${esc(record.id)}"` : ''}>Edit</button><button type="button" class="secondary" data-health-action="${deleteAction}" data-id="${esc(record.id)}" ${record.type === 'clinical' ? `data-delete="${esc(record.id)}"` : ''}>Delete</button></div>` : ''}
        </article>`;
    }).join('') || `<div class="chart-empty">${query || type !== 'all' || from || to ? 'No matching records.' : 'No health records have been recorded yet.'}</div>`;
}

function csvCell(value) {
    let text = String(value ?? '');
    if (/^[=+\-@]/.test(text)) text = `'${text}`;
    return `"${text.replaceAll('"', '""')}"`;
}

function exportHealthHistory() {
    const records = buildHistoryRecords().filter(record =>
        ($('historyType').value === 'all' || record.type === $('historyType').value)
        && (!$('historyFrom').value || record.date >= $('historyFrom').value)
        && (!$('historyTo').value || record.date <= $('historyTo').value)
        && `${record.date} ${record.title} ${record.detail} ${record.source || ''} ${record.notes || ''}`.toLowerCase().includes($('historySearch').value.trim().toLowerCase())
    );
    const rows = [
        ['record_type', 'record_id', 'date', 'record', 'details', 'source', 'notes'],
        ...records.map(record => [record.type, record.id, record.date, record.title, record.detail, record.source || '', record.notes || ''])
    ];
    const csv = rows.map(row => row.map(csvCell).join(',')).join('\r\n');
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = 'medicare-health-history.csv';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function numberChart(title, source, field, unit, { bar = false, partition = null, transform = value => value } = {}) {
    const entries = source.filter(row => row[field] !== null && row[field] !== undefined && Number.isFinite(Number(row[field])))
        .map(row => ({ row, value: transform(Number(row[field])), date: row.logDate || row.measured_at.slice(0, 10) }));
    if (!entries.length) return `<article class="trend-card"><h3>${esc(title)}</h3><div class="chart-empty">No recorded data in this period.</div></article>`;
    const groups = partition
        ? [...new Set(entries.map(entry => partition(entry.row)))]
        : [unit];
    const charts = groups.map(group => {
        const values = entries.filter(entry => !partition || partition(entry.row) === group);
        const min = Math.min(...values.map(item => item.value));
        const max = Math.max(...values.map(item => item.value));
        const bottom = 134;
        const top = 14;
        const left = 26;
        const width = 548;
        const plotHeight = bottom - top;
        const padding = (max - min) * 0.12 || Math.max(1, Math.abs(max) * 0.05);
        const low = min - padding;
        const high = max + padding;
        const step = values.length > 1 ? width / (values.length - 1) : 0;
        const coords = values.map((entry, index) => ({
            ...entry,
            x: left + (values.length > 1 ? index * step : width / 2),
            y: bottom - ((entry.value - low) / (high - low)) * plotHeight
        }));
        const bars = bar
            ? coords.map((point, index) => {
                const barWidth = Math.min(34, width / Math.max(1, coords.length) * 0.55);
                const height = bottom - point.y;
                return `<rect x="${point.x - barWidth / 2}" y="${point.y}" width="${barWidth}" height="${height}" rx="4" fill="#087f78"><title>${esc(point.date)}: ${esc(point.value)} ${esc(group)}</title></rect>`;
            }).join('')
            : '';
        const line = !bar && coords.length > 1
            ? `<polyline points="${coords.map(point => `${point.x},${point.y}`).join(' ')}" fill="none" stroke="#087f78" stroke-width="3"/>`
            : '';
        const points = coords.map(point => `<circle cx="${point.x}" cy="${point.y}" r="5" fill="#087f78"><title>${esc(point.date)}: ${esc(point.value)} ${esc(group)}</title></circle>`).join('');
        const mean = values.reduce((total, item) => total + item.value, 0) / values.length;
        const labels = coords.map((point, index) => index % Math.ceil(coords.length / 6) === 0 || index === coords.length - 1
            ? `<text x="${point.x}" y="154" text-anchor="middle" font-size="10" fill="#60787e">${esc(point.date.slice(5))}</text>` : '').join('');
        return `<div class="trend-series"><p class="muted">${partition ? esc(group) : esc(unit)}</p><svg viewBox="0 0 600 170" role="img" aria-label="${esc(title)} ${esc(group)} chart">
            <line x1="${left}" y1="${bottom}" x2="${left + width}" y2="${bottom}" stroke="#dce8e5"/>
            ${line}${bars}${points}${labels}</svg>
            <small>${values.length} records · Min ${min.toFixed(1)} · Max ${max.toFixed(1)} · Average ${mean.toFixed(1)} ${esc(group)}</small></div>`;
    }).join('');
    return `<article class="trend-card"><h3>${esc(title)}</h3>${charts}</article>`;
}

function categoryTimeline(title, source, field) {
    const entries = source.filter(row => row[field]).slice().sort((a, b) => (a.logDate || '').localeCompare(b.logDate || ''));
    if (!entries.length) return `<article class="trend-card"><h3>${esc(title)}</h3><div class="chart-empty">No recorded data in this period.</div></article>`;
    return `<article class="trend-card"><h3>${esc(title)}</h3><ol class="category-timeline">${entries.map(row =>
        `<li><time>${esc(row.logDate)}</time><span>${esc(row[field])}</span></li>`).join('')}</ol><small>${entries.length} recorded check-ins · categories shown without a score</small></article>`;
}

function symptomFrequencyChart(rows) {
    const counts = new Map();
    for (const row of rows) {
        const label = row.symptomName === 'Other' ? `Other: ${row.otherSymptom}` : row.symptomName;
        if (label !== 'No symptoms') counts.set(label, (counts.get(label) || 0) + 1);
    }
    if (!counts.size) return '<article class="trend-card"><h3>Symptom frequency</h3><div class="chart-empty">No symptoms recorded in this period.</div></article>';
    const max = Math.max(...counts.values());
    return `<article class="trend-card"><h3>Symptom frequency</h3><div class="frequency-list">${[...counts].sort((a, b) => b[1] - a[1]).map(([label, count]) =>
        `<div><span>${esc(label)}</span><span class="frequency-track"><i style="width:${Math.max(4, count * 100 / max)}%"></i></span><b>${count}</b></div>`).join('')}</div><small>Count of self-reported entries; not a severity score.</small></article>`;
}

function drawWellnessCharts(wellness, symptoms) {
    const ascending = wellness.slice().sort((a, b) => a.logDate.localeCompare(b.logDate));
    $('wellnessCharts').innerHTML = [
        numberChart('Sleep duration', ascending, 'sleepMinutes', 'hours', { transform: value => value / 60 }),
        numberChart('Water intake', ascending, 'waterAmount', 'water', { bar: true, partition: row => row.waterUnit || 'unit not recorded' }),
        numberChart('Activity duration', ascending, 'activityMinutes', 'minutes', { bar: true }),
        categoryTimeline('Mood history', ascending, 'mood'),
        categoryTimeline('Energy level history', ascending, 'energyLevel'),
        categoryTimeline('Sleep quality history', ascending, 'sleepQuality'),
        symptomFrequencyChart(symptoms)
    ].join('');
}

async function loadTrendData() {
    const range = currentTrendRange();
    const query = `?from=${encodeURIComponent(range.from)}&to=${encodeURIComponent(range.to)}`;
    const [wellnessData, clinicalData] = await Promise.all([
        api('/wellness/trends' + query),
        api('/health/trends' + query)
    ]);
    drawWellnessCharts(wellnessData.wellness, wellnessData.symptoms);
    clinicalRows = clinicalData;
    if (window.renderHealthHistory) window.renderHealthHistory(clinicalRows);
}

async function loadAll() {
    const date = trackerToday();
    const query = `?date=${encodeURIComponent(date)}`;
    const [wellness, symptoms, labs, preference, sharing, overview, clinical] = await Promise.all([
        api('/wellness'),
        api('/health/symptoms'),
        api('/health/labs'),
        api('/wellness/reminder-preferences'),
        api('/v4/share'),
        api('/health/summary' + query),
        api('/health/records')
    ]);
    wellnessRows = wellness;
    symptomRows = symptoms;
    labRows = labs;
    reminderPreference = preference;
    summary = overview;
    clinicalRows = clinical;
    renderOverview();
    renderLabHistory();
    $('shareHealth').checked = sharing.enabled;
    $('wellnessReminderForm').elements.enabled.checked = preference.enabled;
    $('wellnessReminderForm').elements.reminderTime.value = preference.reminderTime;
    fillWellnessForm(
        wellnessRows.find(row => row.logDate === date),
        symptomRows.filter(row => row.wellnessLogId === wellnessRows.find(item => item.logDate === date)?.id)
    );
    renderUnifiedHistory();
    await loadTrendData();
}

function resetLabForm() {
    resetForm(labForm);
    labForm.elements.testDate.value = trackerToday();
    editingLabId = null;
    $('labSaveButton').textContent = 'Save laboratory result';
    $('labTestPreset').value = '';
}

function fillLabForm(report) {
    editingLabId = report.id;
    labForm.elements.testName.value = report.testName;
    labForm.elements.resultValue.value = report.resultValue;
    labForm.elements.resultUnit.value = report.resultUnit;
    labForm.elements.referenceRange.value = report.referenceRange;
    labForm.elements.testDate.value = report.testDate;
    labForm.elements.measurementSource.value = report.measurementSource;
    labForm.elements.notes.value = report.notes;
    $('labSaveButton').textContent = 'Update laboratory result';
    setTabAndFocus('labs');
}

function selectedLabName() {
    const custom = labForm.elements.testName.value.trim();
    const preset = labForm.elements.testPreset.value;
    return custom || (preset && preset !== 'Other laboratory test' ? preset : '');
}

function renderHistoryAfterLoad() {
    historyPage = 1;
    renderUnifiedHistory();
    renderLabHistory();
    renderOverview();
}

async function refreshRecords() {
    const date = trackerToday();
    const [wellness, symptoms, labs, overview, clinical] = await Promise.all([
        api('/wellness'),
        api('/health/symptoms'),
        api('/health/labs'),
        api('/health/summary?date=' + encodeURIComponent(date)),
        api('/health/records')
    ]);
    wellnessRows = wellness;
    symptomRows = symptoms;
    labRows = labs;
    summary = overview;
    clinicalRows = clinical;
    renderHistoryAfterLoad();
    await loadTrendData();
}

document.querySelectorAll('[data-health-tab]').forEach(button => {
    button.addEventListener('click', () => showTab(button.dataset.healthTab));
    button.addEventListener('keydown', event => {
        if (!['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
        event.preventDefault();
        const tabs = [...document.querySelectorAll('[data-health-tab]')];
        const index = tabs.indexOf(button);
        const direction = event.key === 'ArrowRight' ? 1 : -1;
        tabs[(index + direction + tabs.length) % tabs.length].click();
        tabs[(index + direction + tabs.length) % tabs.length].focus();
    });
});

wellnessForm.addEventListener('submit', async event => {
    event.preventDefault();
    const button = $('wellnessSaveButton');
    button.disabled = true;
    try {
        const body = parseWellnessForm();
        const path = editingWellnessId ? `/wellness/${encodeURIComponent(editingWellnessId)}` : '/wellness';
        const result = await api(path, editingWellnessId ? 'PUT' : 'POST', body);
        resetForm(wellnessForm);
        editingWellnessId = null;
        wellnessForm.elements.logDate.value = trackerToday();
        $('wellnessSaveButton').textContent = 'Save check-in';
        setStatus('wellnessMessage', result.updatedExisting ? 'Today’s check-in was updated.' : 'Wellness check-in saved.');
        await refreshRecords();
    } catch (error) {
        setStatus('wellnessMessage', error.message, true);
    } finally {
        button.disabled = false;
    }
});

$('wellnessDate').addEventListener('change', () => {
    const date = wellnessForm.elements.logDate.value;
    const existing = wellnessRows.find(row => row.logDate === date);
    fillWellnessForm(existing, symptomRows.filter(item => item.wellnessLogId === existing?.id));
    setStatus('wellnessMessage', existing ? 'This date has a saved check-in. Saving updates it.' : '');
});

$('wellnessClearButton').addEventListener('click', () => {
    fillWellnessForm(null);
    setStatus('wellnessMessage', '');
});

$('wellnessSymptoms').addEventListener('change', event => {
    if (event.target.value === 'No symptoms' && event.target.checked) {
        $('wellnessSymptoms').querySelectorAll('input:not([value="No symptoms"])').forEach(input => { input.checked = false; });
    } else if (event.target.checked) {
        const none = $('wellnessSymptoms').querySelector('[value="No symptoms"]');
        if (none) none.checked = false;
    }
});

labForm.addEventListener('submit', async event => {
    event.preventDefault();
    const button = $('labSaveButton');
    button.disabled = true;
    try {
        const data = new FormData(labForm);
        const body = {
            testName: selectedLabName(),
            resultValue: String(data.get('resultValue') || ''),
            resultUnit: String(data.get('resultUnit') || ''),
            referenceRange: String(data.get('referenceRange') || ''),
            testDate: String(data.get('testDate') || ''),
            measurementSource: String(data.get('measurementSource') || ''),
            notes: String(data.get('notes') || '')
        };
        const path = editingLabId ? `/health/labs/${encodeURIComponent(editingLabId)}` : '/health/labs';
        await api(path, editingLabId ? 'PUT' : 'POST', body);
        resetLabForm();
        setStatus('labMessage', 'Laboratory report saved.');
        await refreshRecords();
    } catch (error) {
        setStatus('labMessage', error.message, true);
    } finally {
        button.disabled = false;
    }
});

$('labClearButton').addEventListener('click', () => {
    resetLabForm();
    setStatus('labMessage', '');
});

$('labTestPreset').addEventListener('change', () => {
    const value = $('labTestPreset').value;
    if (value && value !== 'Other laboratory test') labForm.elements.testName.value = value;
    else if (value === 'Other laboratory test') labForm.elements.testName.value = '';
});

$('wellnessReminderForm').addEventListener('submit', async event => {
    event.preventDefault();
    const form = event.currentTarget;
    try {
        const preference = await api('/wellness/reminder-preferences', 'PUT', {
            enabled: form.elements.enabled.checked,
            reminderTime: form.elements.reminderTime.value,
            timezone: reminderPreference?.timezone || localInputTimeZone()
        });
        reminderPreference = preference;
        setStatus('reminderMessage', preference.enabled ? 'Optional reminder preference saved.' : 'Reminder disabled.');
    } catch (error) {
        setStatus('reminderMessage', error.message, true);
    }
});

$('shareHealth').addEventListener('change', async event => {
    event.target.disabled = true;
    try {
        await api('/v4/share', 'PUT', { enabled: event.target.checked });
        setStatus('sharingMessage', event.target.checked ? 'Sharing enabled for assigned doctors.' : 'Sharing revoked.');
    } catch (error) {
        event.target.checked = !event.target.checked;
        setStatus('sharingMessage', error.message, true);
    } finally {
        event.target.disabled = false;
    }
});

function applyTrendRange() {
    const from = $('customFrom').value;
    const to = $('customTo').value;
    if (!from || !to || from > to) {
        setStatus('wellnessMessage', 'Choose a valid trend date range.', true);
        return;
    }
    customTrendRange = { from, to };
    loadTrendData().catch(error => setStatus('wellnessMessage', error.message, true));
}

$('range').addEventListener('click', event => {
    const button = event.target.closest('[data-days]');
    if (!button) return;
    trendDays = Number(button.dataset.days);
    customTrendRange = null;
    loadTrendData().catch(error => setStatus('wellnessMessage', error.message, true));
});
$('customRangeToggle').addEventListener('click', () => {
    $('customRangeFields').hidden = !$('customRangeFields').hidden;
    customTrendRange = null;
});
$('applyCustomRange').addEventListener('click', applyTrendRange);

for (const id of ['historySearch', 'historyType', 'historyFrom', 'historyTo']) {
    $(id).addEventListener(id === 'historySearch' ? 'input' : 'change', () => {
        historyPage = 1;
        renderUnifiedHistory();
    });
}
$('historyMore').addEventListener('click', () => {
    historyPage++;
    renderUnifiedHistory();
});
$('printHistory').addEventListener('click', () => window.print());
$('reload').addEventListener('click', () => refreshRecords().catch(error => setStatus('wellnessMessage', error.message, true)));

function editSymptom(record) {
    const form = $('symptomEditForm');
    editingSymptomId = record.id;
    for (const key of ['symptomName', 'otherSymptom', 'severity', 'onsetDate', 'notes']) {
        form.elements[key].value = record[key] || '';
    }
    setStatus('symptomEditMessage', '');
    $('symptomDialog').showModal();
}

async function performHistoryAction(event) {
    const button = event.target.closest('[data-health-action]');
    if (!button) return;
    const id = button.dataset.id;
    const action = button.dataset.healthAction;
    if (action === 'edit-clinical' || action === 'delete-clinical') return;
    const wellness = wellnessRows.find(row => row.id === id);
    const lab = labRows.find(row => row.id === id);
    const symptom = symptomRows.find(row => row.id === id);
    if (action === 'edit-wellness' && wellness) {
        fillWellnessForm(wellness, symptomRows.filter(item => item.wellnessLogId === wellness.id));
        setTabAndFocus('daily');
        $('wellnessForm').scrollIntoView({ behavior: 'smooth' });
        return;
    }
    if (action === 'edit-clinical') {
        setTabAndFocus('clinical');
        return;
    }
    if (action === 'edit-lab' && lab) {
        fillLabForm(lab);
        return;
    }
    if (action === 'edit-symptom' && symptom) {
        editSymptom(symptom);
        return;
    }
    if (!action.startsWith('delete-') || !confirm('Delete this saved record? This cannot be undone.')) return;
    try {
        if (action === 'delete-wellness') await api(`/wellness/${encodeURIComponent(id)}`, 'DELETE');
        else if (action === 'delete-lab') await api(`/health/labs/${encodeURIComponent(id)}`, 'DELETE');
        else if (action === 'delete-symptom') await api(`/health/symptoms/${encodeURIComponent(id)}`, 'DELETE');
        else if (action === 'delete-clinical') await api(`/health/records/${encodeURIComponent(id)}`, 'DELETE');
        else return;
        await refreshRecords();
        setStatus(action.includes('lab') ? 'labMessage' : 'wellnessMessage', 'Record deleted.');
    } catch (error) {
        setStatus(action.includes('lab') ? 'labMessage' : 'wellnessMessage', error.message, true);
    }
}

$('history').addEventListener('click', event => performHistoryAction(event).catch(error => setStatus('wellnessMessage', error.message, true)));
$('labHistory').addEventListener('click', event => performHistoryAction(event).catch(error => setStatus('labMessage', error.message, true)));

$('symptomEditForm').addEventListener('submit', async event => {
    event.preventDefault();
    const form = event.currentTarget;
    try {
        await api(`/health/symptoms/${encodeURIComponent(editingSymptomId)}`, 'PUT', Object.fromEntries(new FormData(form)));
        $('symptomDialog').close();
        await refreshRecords();
        setStatus('wellnessMessage', 'Symptom record updated.');
    } catch (error) {
        setStatus('symptomEditMessage', error.message, true);
    }
});
$('closeSymptomDialog').addEventListener('click', () => $('symptomDialog').close());

window.renderHealthHistory = records => {
    if (records) clinicalRows = records;
    renderUnifiedHistory();
};
window.exportHealthHistory = exportHealthHistory;
window.addEventListener('health-tracker:clinical-rows', event => {
    clinicalRows = event.detail || [];
    renderUnifiedHistory();
});

loadAll().catch(error => {
    setStatus('wellnessMessage', error.message || 'Unable to load health records. Please refresh or sign in again.', true);
    $('todayStatus').textContent = 'Health records unavailable';
});
