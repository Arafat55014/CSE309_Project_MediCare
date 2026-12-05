requireRole('patient');
let doctors = [];
let doctorId = '';
let selectedTime = '';
let currentIntent = null;
let demoMode = false;
const date = $('date');
const dialog = $('paymentDialog');
date.min = new Date(Date.now() + 21600000).toISOString().slice(0, 10);
date.value = new Date(Date.now() + 108000000).toISOString().slice(0, 10);

function drawDoctors() {
    $('doctors').innerHTML = doctors
        .filter(doctor => !$('specialty').value || doctor.specialty === $('specialty').value)
        .map(doctor => `<article class="doctor-card">
            <div class="avatar">${esc(doctor.full_name.replace('Dr. ', '').split(' ').map(part => part[0]).join(''))}</div>
            <h3>${esc(doctor.full_name)}</h3>
            <p>${esc(doctor.specialty)} · ${esc(doctor.qualification)}</p>
            <p><strong>৳${doctor.consultationFee}</strong> / consultation</p>
            <p class="muted">${esc(({ Medicine: 'General medical consultation', Cardiology: 'Heart and circulation', Pediatrics: 'Child health' })[doctor.specialty] || 'Consultation')}</p>
            <span class="tag">${esc(doctor.availability)}</span>
            <p><button data-id="${esc(doctor.id)}" ${doctor.availability === 'Unavailable' ? 'disabled' : ''}>View slots</button></p>
        </article>`).join('');
}

async function loadSlots() {
    selectedTime = '';
    $('submit').disabled = true;
    $('chosen').textContent = '';
    if (!doctorId) return;
    try {
        const result = await A.apiFetch('/slots?doctorId=' + encodeURIComponent(doctorId) + '&date=' + encodeURIComponent(date.value));
        $('slots').innerHTML = result.slots.map(slot => `<button type="button" class="secondary" data-time="${esc(slot.time)}" ${slot.available ? '' : 'disabled'}>${esc(slot.time)}${slot.available ? '' : ' · Busy'}</button>`).join('');
    } catch (e) {
        error(e);
    }
}

async function paymentHistory() {
    const list = await A.apiFetch('/v7/payments');
    $('payments').innerHTML = [...list].reverse().map(payment => `<div class="item">
        <div><strong>${esc(payment.method)} · ৳${esc(payment.amount)}</strong>
            <p class="muted">${esc(payment.date)} · ${esc(payment.startTime)} · ${esc(payment.transactionId || payment.id)}</p></div>
        <div class="actions"><span class="tag">${esc(payment.status)}</span>
            ${['Paid', 'PaidUnbooked'].includes(payment.status) ? `<button type="button" class="secondary" data-receipt="${esc(payment.id)}">Print receipt</button>` : ''}</div>
    </div>`).join('') || '<p class="muted">No checkout transactions yet.</p>';
}

async function sessions() {
    const result = await A.apiFetch('/overview');
    $('sessions').innerHTML = result.visits.filter(visit => visit.consultationMode === 'telemedicine').map(visit => `<div class="item">
        <div><strong>${esc(visit.doctorName)}</strong>
            <p class="muted">${esc(visit.date)} · ${esc(visit.startTime)} · ${esc(visit.status)}</p>
            <p class="muted">${esc(visit.paymentStatus || 'Unpaid')} ${visit.amount != null ? '· ৳' + esc(visit.amount) : ''} ${visit.transactionId ? '· ' + esc(visit.transactionId) : ''}</p></div>
        <div class="actions">
            ${['Confirmed', 'In-Consultation'].includes(visit.status) ? `<a class="btn" href="/telemedicine/video.html?room=${encodeURIComponent(visit.room_code)}">Open demo session</a>` : ''}
            ${['Waiting', 'Confirmed'].includes(visit.status) ? `<button type="button" class="secondary" data-cancel="${esc(visit.uniqueId)}">Cancel</button><button type="button" class="secondary" data-reschedule="${esc(visit.uniqueId)}" data-doctor="${esc(visit.doctorId)}">Reschedule</button>` : ''}
        </div>
    </div>`).join('') || '<p>No sessions booked.</p>';
}

async function printReceipt(id) {
    const popup = window.open('', '_blank');
    if (!popup) throw new Error('Allow pop-ups to print the receipt.');
    try {
        const receipt = await A.apiFetch('/v7/payments/' + encodeURIComponent(id) + '/receipt');
        const safe = value => esc(value);
        popup.document.write(`<!doctype html><html lang="en"><meta charset="utf-8"><title>Medicare payment receipt</title>
            <style>body{font:16px Arial,sans-serif;max-width:680px;margin:40px auto;color:#18333b}
            h1{color:#087f78}dl{display:grid;grid-template-columns:180px 1fr;gap:12px}dt{font-weight:bold}
            @media print{button{display:none}}</style><h1>Medicare payment receipt</h1>
            <p>Payment receipt · ${safe(receipt.status)}</p><dl>
            <dt>Receipt / transaction ID</dt><dd>${safe(receipt.receiptNumber)}</dd>
            <dt>Patient</dt><dd>${safe(receipt.patientName)}</dd><dt>Doctor</dt><dd>${safe(receipt.doctorName)}</dd>
            <dt>Consultation</dt><dd>${safe(receipt.date)} at ${safe(receipt.startTime)}</dd>
            <dt>Payment method</dt><dd>${safe(receipt.method)}</dd><dt>Amount</dt><dd>৳${safe(receipt.amount)} ${safe(receipt.currency)}</dd>
            <dt>Transaction ID</dt><dd>${safe(receipt.transactionId)}</dd></dl>
            <button onclick="window.print()">Print</button></html>`);
        popup.document.close();
        popup.focus();
        popup.print();
    } catch (e) {
        popup.close();
        throw e;
    }
}

async function loadPaymentOptions() {
    const result = await A.apiFetch('/v7/payment-options');
    demoMode = result.mode === 'demo';
    $('paymentMode').textContent = demoMode ? 'Local demo mode' : 'Authorized bKash sandbox';
    $('paymentMethods').innerHTML = '<legend>Select a payment method</legend>' + result.methods.map((method, index) => `<label class="wallet ${method.id.toLowerCase().includes('bkash') ? 'bkash' : 'nagad'}">
        <input type="radio" name="wallet" value="${esc(method.id)}" ${index === 0 ? 'required' : ''}>
        <b>${esc(method.id.includes('bKash') ? 'bKash' : 'Nagad')}</b><small>${esc(method.label)}</small>
    </label>`).join('');
    $('paymentMethods').querySelectorAll('input').forEach(input => input.required = true);
}

$('specialty').onchange = drawDoctors;
$('doctors').onclick = event => {
    const button = event.target.closest('[data-id]');
    if (!button) return;
    doctorId = button.dataset.id;
    const doctor = doctors.find(item => item.id === doctorId);
    $('selected').textContent = doctor.full_name;
    $('fee').textContent = '৳' + doctor.consultationFee;
    loadSlots();
    $('booking').scrollIntoView({ behavior: 'smooth' });
};
date.onchange = loadSlots;
$('slots').onclick = event => {
    const button = event.target.closest('[data-time]');
    if (!button || button.disabled) return;
    selectedTime = button.dataset.time;
    $('chosen').textContent = 'Selected: ' + date.value + ' at ' + selectedTime;
    $('submit').disabled = false;
};

$('book').onsubmit = async event => {
    event.preventDefault();
    if (!doctorId || !selectedTime) return;
    $('submit').disabled = true;
    try {
        currentIntent = await A.apiFetch('/v7/payments', {
            method: 'POST',
            body: JSON.stringify({
                doctorId,
                date: date.value,
                startTime: selectedTime,
                complaints: $('reason').value,
                method: new FormData($('book')).get('wallet')
            })
        });
        await paymentHistory();
        if (currentIntent.mode === 'sandbox') {
            location.assign(currentIntent.checkoutURL);
            return;
        }
        $('payTitle').textContent = currentIntent.method + ' local demo checkout';
        $('payDetails').textContent = '৳' + currentIntent.amount + ' · ' + currentIntent.date + ' at ' + currentIntent.startTime;
        dialog.showModal();
    } catch (e) {
        $('message').textContent = e.message;
        await loadSlots();
    }
};

async function finishDemo(outcome) {
    if (!currentIntent) return;
    for (const button of dialog.querySelectorAll('button')) button.disabled = true;
    try {
        const result = await A.apiFetch('/v7/payments/' + encodeURIComponent(currentIntent.id), {
            method: 'POST',
            body: JSON.stringify({ outcome })
        });
        $('message').textContent = outcome === 'success'
            ? 'Local demo payment successful. Reference: ' + result.transactionId
            : outcome === 'failure' ? 'Local demo payment failed.' : 'Local demo checkout cancelled.';
        if (outcome === 'success') $('reason').value = '';
    } catch (e) {
        $('message').textContent = e.message;
    } finally {
        currentIntent = null;
        dialog.close();
        for (const button of dialog.querySelectorAll('button')) button.disabled = false;
        await Promise.allSettled([loadSlots(), sessions(), paymentHistory()]);
    }
}

$('paySuccess').onclick = () => finishDemo('success');
$('payFail').onclick = () => finishDemo('failure');
$('payCancel').onclick = () => finishDemo('cancel');
dialog.addEventListener('cancel', event => {
    event.preventDefault();
    finishDemo('cancel');
});
$('payments').onclick = event => {
    const button = event.target.closest('[data-receipt]');
    if (button) printReceipt(button.dataset.receipt).catch(error);
};
$('sessions').onclick = async event => {
    const reschedule = event.target.closest('[data-reschedule]');
    if (reschedule) {
        const form = document.createElement('form');
        form.className = 'panel';
        form.innerHTML = '<label>New date<input type="date" required></label><label>Available time<select required></select></label><button>Save new slot</button>';
        reschedule.closest('.item').append(form);
        reschedule.disabled = true;
        const newDate = form.querySelector('input');
        const newTime = form.querySelector('select');
        newDate.min = date.min;
        newDate.value = date.value;
        const fill = async () => {
            const result = await A.apiFetch('/slots?doctorId=' + encodeURIComponent(reschedule.dataset.doctor) + '&date=' + encodeURIComponent(newDate.value));
            newTime.replaceChildren(...result.slots.filter(slot => slot.available).map(slot => new Option(slot.time, slot.time)));
        };
        newDate.onchange = () => fill().catch(error);
        form.onsubmit = async e => {
            e.preventDefault();
            try {
                await A.apiFetch('/appointments/' + encodeURIComponent(reschedule.dataset.reschedule), {
                    method: 'PATCH',
                    body: JSON.stringify({ action: 'reschedule', date: newDate.value, startTime: newTime.value })
                });
                await sessions();
            } catch (e) {
                error(e);
            }
        };
        await fill().catch(error);
        return;
    }
    const cancel = event.target.closest('[data-cancel]');
    if (!cancel || !confirm('Cancel appointment?')) return;
    try {
        await A.apiFetch('/appointments/' + encodeURIComponent(cancel.dataset.cancel), {
            method: 'PATCH',
            body: JSON.stringify({ action: 'cancel' })
        });
        await Promise.all([sessions(), loadSlots(), paymentHistory()]);
    } catch (e) {
        error(e);
    }
};

async function initialize() {
    const [directory] = await Promise.all([
        A.apiFetch('/doctors'),
        loadPaymentOptions(),
        paymentHistory(),
        sessions()
    ]);
    doctors = directory.doctors;
    for (const specialty of new Set(doctors.map(doctor => doctor.specialty))) {
        $('specialty').add(new Option(specialty, specialty));
    }
    drawDoctors();
    const query = new URLSearchParams(location.search);
    const paymentStatus = query.get('paymentStatus');
    if (paymentStatus) {
        const messages = {
            paid: 'bKash sandbox payment verified and appointment confirmed.',
            failed: 'bKash payment failed. No appointment was confirmed.',
            cancelled: 'bKash checkout cancelled. No appointment was confirmed.',
            expired: 'bKash checkout expired. No appointment was confirmed.',
            review: 'Payment was received but the appointment needs clinic review.',
            pending: 'Payment status is pending provider verification. Check payment history shortly.'
        };
        $('message').textContent = messages[paymentStatus] || 'Unable to verify the payment callback.';
        await Promise.all([paymentHistory(), sessions()]);
    }
    const preselected = query.get('doctorId');
    if (doctors.some(doctor => doctor.id === preselected)) {
        doctorId = preselected;
        $('selected').textContent = doctors.find(doctor => doctor.id === doctorId).full_name;
        $('fee').textContent = '৳' + doctors.find(doctor => doctor.id === doctorId).consultationFee;
        await loadSlots();
    }
}

initialize().catch(error);
