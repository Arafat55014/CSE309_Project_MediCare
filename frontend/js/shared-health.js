(function () {
    const user = CityCareAPI.getUser();
    if (user?.role !== 'doctor') return;

    const escape = CityCareAPI.escapeHtml;
    let requestId = 0;

    async function appendSharedHealth() {
        const detail = document.getElementById('detail');
        const visitSelect = document.getElementById('visit');
        if (!detail || !visitSelect?.value || !detail.querySelector('.v4-card')
            || detail.querySelector('[data-shared-health]')) return;

        const section = document.createElement('section');
        section.className = 'v4-card';
        section.dataset.sharedHealth = 'true';
        section.innerHTML = '<h3>Patient-shared health information</h3><p class="muted">Loading shared records…</p>';
        detail.append(section);

        const id = ++requestId;
        const visitId = visitSelect.value;
        try {
            const result = await CityCareAPI.apiFetch(`/v4/visit/${encodeURIComponent(visitId)}`);
            if (id !== requestId || !section.isConnected || visitSelect.value !== visitId) return;

            const records = [
                ...(result.wellness || []).slice(0, 10).map(row => ({
                    date: row.logDate,
                    title: 'Daily wellness',
                    detail: [
                        row.mood && `Mood: ${row.mood}`,
                        row.energyLevel && `Energy: ${row.energyLevel}`,
                        row.sleepMinutes != null && `Sleep: ${(row.sleepMinutes / 60).toFixed(1)} hours`,
                        row.generalHealth
                    ].filter(Boolean).join(' · ')
                })),
                ...(result.health || []).slice(0, 10).map(row => ({
                    date: row.measured_at?.slice(0, 10) || '',
                    title: 'Clinical measurement',
                    detail: [
                        row.systolic_bp != null && row.diastolic_bp != null && `BP ${row.systolic_bp}/${row.diastolic_bp}`,
                        row.pulse_bpm != null && `Pulse ${row.pulse_bpm} bpm`,
                        row.glucose_mgdl != null && `Glucose ${row.glucose_mgdl} mg/dL`,
                        row.spo2_pct != null && `SpO₂ ${row.spo2_pct}%`,
                        row.temperature_c != null && `Temperature ${row.temperature_c} °C`
                    ].filter(Boolean).join(' · ')
                })),
                ...(result.symptoms || []).slice(0, 10).map(row => ({
                    date: row.onsetDate || row.createdAt?.slice(0, 10) || '',
                    title: row.symptomName === 'Other' ? `Symptom: ${row.otherSymptom}` : `Symptom: ${row.symptomName}`,
                    detail: row.severity ? `Self-reported ${row.severity}` : 'Self-reported'
                })),
                ...(result.labs || []).slice(0, 10).map(row => ({
                    date: row.testDate,
                    title: `Laboratory: ${row.testName}`,
                    detail: `Result: ${row.resultValue}${row.resultUnit ? ` ${row.resultUnit}` : ''}`
                }))
            ];
            section.innerHTML = `<h3>Patient-shared health information</h3>${records.length
                ? records.map(row => `<article class="item"><div><strong>${escape(row.title)}</strong><p>${escape(row.date)} · ${escape(row.detail)}</p></div></article>`).join('')
                : '<p class="muted">No health information is currently shared by this patient.</p>'}`;
        } catch (error) {
            if (id === requestId && section.isConnected) {
                section.innerHTML = `<h3>Patient-shared health information</h3><p role="status">${escape(error.message)}</p>`;
            }
        }
    }

    document.addEventListener('change', event => {
        if (event.target.id !== 'visit') return;
        requestId++;
        document.querySelectorAll('[data-shared-health]').forEach(section => section.remove());
    }, true);

    new MutationObserver(appendSharedHealth).observe(document.getElementById('workspace'), {
        childList: true,
        subtree: true
    });
})();
