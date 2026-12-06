requireRole('patient');

const metrics = [
    ['systolic_bp', 'Systolic BP', 'mmHg'],
    ['diastolic_bp', 'Diastolic BP', 'mmHg'],
    ['glucose_mgdl', 'Blood glucose', 'mg/dL'],
    ['pulse_bpm', 'Heart rate', 'bpm'],
    ['temperature_c', 'Temperature', '°C'],
    ['spo2_pct', 'Oxygen saturation', '%'],
    ['weight_kg', 'Weight', 'kg'],
    ['height_cm', 'Height', 'cm']
];
const form = $('measure');
const references = {
    glucose_mgdl: 'Fasting laboratory plasma glucose: 99 mg/dL or below (NIDDK); other contexts differ.',
    pulse_bpm: 'Adult resting reference: 60–100 bpm.',
    temperature_c: 'Adult reference: 36.5–37.3 °C; measurement site matters.',
    spo2_pct: 'Typical oxygen saturation: 95–100%; individual conditions may differ.',
    weight_kg: 'No universal normal value; record measured weight only.',
    height_cm: 'No universal normal value; record measured height only.'
};

let rows = [];
let days = 7;
let customRange = null;
let editing = null;

const localDate = date => {
    const adjusted = new Date(date.getTime() - date.getTimezoneOffset() * 60000);
    return adjusted.toISOString().slice(0, 10);
};
const localDateTime = () => {
    const adjusted = new Date(Date.now() - new Date().getTimezoneOffset() * 60000);
    return adjusted.toISOString().slice(0, 16);
};
const timeLabel = value => new Date(value).toLocaleString();

$('otherFields').innerHTML = metrics.slice(2).map(([key, name, unit]) => `
    <label class="measurement-field">
        <span class="metric-label">${name}<small>${unit}</small></span>
        <input name="${key}" type="number" min="0.1" ${key === 'spo2_pct' ? 'max="100"' : ''} step="any" placeholder="Enter measured value">
        <span class="field-reference">${references[key]}</span>
    </label>
`).join('');
$('metric').innerHTML = '<option value="bp">Blood pressure (both)</option>'
    + metrics.map(([key, name, unit]) => `<option value="${key}">${name} (${unit})</option>`).join('');

function setMessage(text, isError = false) {
    $('message').textContent = text;
    $('message').className = isError ? 'error' : '';
}

function updateBloodPressurePreview() {
    $('bpPreview').textContent = `${form.elements.systolic_bp.value || '—'} / ${form.elements.diastolic_bp.value || '—'}`;
}

function clearForm() {
    editing = null;
    HTMLFormElement.prototype.reset.call(form);
    form.elements.measured_at.value = localDateTime();
    $('save').textContent = 'Save measurements';
    updateBloodPressurePreview();
}

function rangeBounds() {
    if (customRange) {
        return [
            new Date(`${customRange.from}T00:00:00`).getTime(),
            new Date(`${customRange.to}T23:59:59.999`).getTime()
        ];
    }

    const end = Date.now();
    return [end - days * 86400000, end];
}

function period() {
    const [start, end] = rangeBounds();
    return rows
        .filter(row => Date.parse(row.measured_at) >= start && Date.parse(row.measured_at) <= end)
        .sort((a, b) => Date.parse(a.measured_at) - Date.parse(b.measured_at));
}

function draw() {
    const data = period();
    const description = customRange
        ? `${customRange.from} to ${customRange.to}`
        : `Last ${days} day${days === 1 ? '' : 's'}`;
    $('rangeLabel').textContent = `${description} · ${data.length} saved record${data.length === 1 ? '' : 's'}`;

    const cards = [['bp', 'Blood pressure', 'mmHg'], ...metrics.slice(2)];
    $('summary').innerHTML = cards.map(([key, name, unit]) => {
        const record = [...data].reverse().find(item => key === 'bp'
            ? item.systolic_bp != null && item.diastolic_bp != null
            : item[key] != null);
        const value = record
            ? key === 'bp'
                ? `${esc(record.systolic_bp)} / ${esc(record.diastolic_bp)}`
                : esc(record[key])
            : '—';
        const recordedAt = record ? ` · ${esc(timeLabel(record.measured_at))}` : ' · No reading';
        return `<div class="health-card"><span>${name}</span><strong>${value}</strong><small>${unit}${recordedAt}</small></div>`;
    }).join('');

    drawChart(data);
    drawHistory(data);
}

function drawChart(data) {
    const selected = $('metric').value;
    const selectedMetrics = selected === 'bp'
        ? metrics.slice(0, 2)
        : metrics.filter(([key]) => key === selected);
    const series = selectedMetrics.map(([key, name]) => ({
        name,
        values: data
            .filter(row => row[key] != null)
            .map(row => [Date.parse(row.measured_at), Number(row[key])])
    }));
    const values = series.flatMap(item => item.values);

    if (!values.length) {
        $('chartStats').replaceChildren();
        $('chart').innerHTML = '<div class="chart-empty">No measurements for this metric in the selected period.</div>';
        return;
    }

    let low = Math.min(...values.map(([, value]) => value));
    let high = Math.max(...values.map(([, value]) => value));
    const padding = (high - low) * 0.12 || Math.max(1, Math.abs(high) * 0.04);
    low -= padding;
    high += padding;

    const [start, end] = rangeBounds();
    const x = time => 72 + ((time - start) / Math.max(1, end - start)) * 650;
    const y = value => 230 - ((value - low) / (high - low)) * 190;
    const colors = ['#087f78', '#506ab1'];
    let svg = '<svg class="chart-svg7" viewBox="0 0 760 285" role="img" aria-label="Recorded measurement trend">';

    for (let index = 0; index < 5; index++) {
        const value = low + ((high - low) * index) / 4;
        const coordinate = y(value);
        svg += `<line x1="72" x2="722" y1="${coordinate}" y2="${coordinate}" stroke="#dfebe8"/>`;
        svg += `<text x="63" y="${coordinate + 4}" text-anchor="end" font-size="11" fill="#60787e">${value.toFixed(1)}</text>`;
    }

    for (let index = 0; index < 5; index++) {
        const time = start + ((end - start) * index) / 4;
        const label = new Date(time).toLocaleString(undefined, days === 1 && !customRange
            ? { hour: '2-digit', minute: '2-digit' }
            : { month: 'short', day: 'numeric' });
        svg += `<text x="${x(time)}" y="255" text-anchor="middle" font-size="11" fill="#60787e">${esc(label)}</text>`;
    }

    series.forEach((item, index) => {
        const points = item.values.map(([time, value]) => `${x(time)},${y(value)}`).join(' ');
        svg += `<polyline points="${points}" fill="none" stroke="${colors[index]}" stroke-width="3"/>`;
        item.values.forEach(([time, value]) => {
            svg += `<circle cx="${x(time)}" cy="${y(value)}" r="4" fill="${colors[index]}"><title>${esc(timeLabel(time))}: ${value}</title></circle>`;
        });
        svg += `<text x="${80 + index * 200}" y="18" font-size="13" fill="${colors[index]}">● ${esc(item.name)}</text>`;
    });

    $('chart').innerHTML = `${svg}</svg>`;
    $('chartStats').innerHTML = series.filter(item => item.values.length).map(item => {
        const readings = item.values.map(([, value]) => value);
        const average = readings.reduce((total, value) => total + value, 0) / readings.length;
        return `<div><span>${esc(item.name)}</span><strong>${readings.length} readings</strong><small>Min ${Math.min(...readings).toFixed(1)} · Max ${Math.max(...readings).toFixed(1)} · Avg ${average.toFixed(1)}</small></div>`;
    }).join('');
}

function drawHistory(data) {
    if (typeof window.renderHealthHistory === 'function') {
        window.renderHealthHistory(rows);
        return;
    }
    const query = $('historySearch').value.trim().toLowerCase();
    const visible = data.filter(record => {
        const searchable = [
            record.measured_at,
            record.context,
            record.notes,
            ...metrics.map(([key]) => record[key])
        ].join(' ').toLowerCase();
        return searchable.includes(query);
    });

    $('history').innerHTML = visible.slice().reverse().map(record => `
        <article class="history-record">
            <strong>${esc(timeLabel(record.measured_at))}</strong>
            <p>${metrics.filter(([key]) => record[key] != null)
                .map(([key, name, unit]) => `${name}: ${esc(record[key])} ${unit}`).join(' · ')}</p>
            <p class="muted">${esc(record.context || '')}${record.notes ? ` · ${esc(record.notes)}` : ''}</p>
            <div class="actions">
                <button class="secondary" type="button" data-edit="${esc(record.id)}">Edit</button>
                <button class="secondary" type="button" data-delete="${esc(record.id)}">Delete</button>
            </div>
        </article>
    `).join('') || `<p class="muted">${query ? 'No matching measurements.' : 'No saved readings in this period.'}</p>`;
}

function csvCell(value) {
    let text = String(value ?? '');
    if (/^[=+\-@]/.test(text)) text = `'${text}`;
    return `"${text.replaceAll('"', '""')}"`;
}

function exportCsv() {
    if (typeof window.exportHealthHistory === 'function') {
        window.exportHealthHistory();
        return;
    }
    const data = period();
    const columns = ['measured_at', 'context', ...metrics.map(([key]) => key), 'notes'];
    const lines = [
        columns,
        ...data.map(record => [
            record.measured_at,
            record.context,
            ...metrics.map(([key]) => record[key]),
            record.notes
        ])
    ];
    const csv = lines.map(line => line.map(csvCell).join(',')).join('\r\n');
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = 'medicare-health-measurements.csv';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function load() {
    rows = await A.apiFetch('/health/records');
    window.dispatchEvent(new CustomEvent('health-tracker:clinical-rows', { detail: rows }));
    draw();
}

function setRangeButton(button) {
    $('range').querySelectorAll('[data-days]').forEach(item => {
        item.classList.toggle('selected', item === button);
        if (item === button) item.setAttribute('aria-pressed', 'true');
        else item.setAttribute('aria-pressed', 'false');
    });
}

$('range').addEventListener('click', event => {
    const button = event.target.closest('[data-days]');
    if (!button) return;
    days = Number(button.dataset.days);
    customRange = null;
    $('customRangeFields').hidden = true;
    setRangeButton(button);
    draw();
});

$('customRangeToggle').addEventListener('click', () => {
    $('customRangeFields').hidden = !$('customRangeFields').hidden;
});

$('applyCustomRange').addEventListener('click', () => {
    const from = $('customFrom').value;
    const to = $('customTo').value;
    if (!from || !to || from > to) {
        setMessage('Choose a valid date range.', true);
        return;
    }
    customRange = { from, to };
    $('range').querySelectorAll('[data-days]').forEach(button => {
        button.classList.remove('selected');
        button.setAttribute('aria-pressed', 'false');
    });
    setMessage('');
    draw();
});

$('metric').addEventListener('change', () => drawChart(period()));
$('historySearch').addEventListener('input', () => drawHistory(period()));
$('exportCsv').addEventListener('click', exportCsv);
$('clearFormButton').addEventListener('click', () => {
    clearForm();
    setMessage('');
});
$('reload').addEventListener('click', () => load().catch(error => setMessage(error.message, true)));
form.addEventListener('input', updateBloodPressurePreview);

form.addEventListener('submit', async event => {
    event.preventDefault();
    const button = $('save');
    button.disabled = true;

    try {
        const body = Object.fromEntries(new FormData(form));
        body.measured_at = new Date(body.measured_at).toISOString();
        const recordPath = '/health/records' + (editing ? `/${encodeURIComponent(editing)}` : '');
        await A.apiFetch(recordPath, {
            method: editing ? 'PUT' : 'POST',
            body: JSON.stringify(body)
        });
        clearForm();
        setMessage('Measurements saved.');
        await load();
    } catch (error) {
        setMessage(error.message, true);
    } finally {
        button.disabled = false;
    }
});

$('history').addEventListener('click', async event => {
    const button = event.target.closest('button');
    if (!button) return;
    const record = rows.find(item => String(item.id) === (button.dataset.edit || button.dataset.delete || button.dataset.id));
    if (!record) return;

    if (button.dataset.edit || button.dataset.healthAction === 'edit-clinical') {
        editing = record.id;
        for (const element of form.elements) {
            if (element.name && element.name in record) element.value = record[element.name] ?? '';
        }
        const date = new Date(record.measured_at);
        const adjusted = new Date(date.getTime() - date.getTimezoneOffset() * 60000);
        form.elements.measured_at.value = adjusted.toISOString().slice(0, 16);
        $('save').textContent = 'Update measurements';
        updateBloodPressurePreview();
        $('measurements').scrollIntoView({ behavior: 'smooth' });
        return;
    }

    if (!confirm('Delete this measurement record? This cannot be undone.')) return;
    try {
        await A.apiFetch(`/health/records/${encodeURIComponent(record.id)}`, { method: 'DELETE' });
        if (String(editing) === String(record.id)) clearForm();
        await load();
        setMessage('Measurement deleted.');
    } catch (error) {
        setMessage(error.message, true);
    }
});

const today = localDate(new Date());
const weekAgo = new Date();
weekAgo.setDate(weekAgo.getDate() - 6);
$('customFrom').value = localDate(weekAgo);
$('customTo').value = today;
clearForm();
load().catch(error => setMessage(error.message, true));
