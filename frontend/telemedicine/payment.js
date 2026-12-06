requireRole('patient');
let doctors = [];
let doctorId = '';
let selectedTime = '';
let currentIntent = null;
let demoMode = false;
let demoReceiptPaymentId = null;
let presentationDemoDoctors = [];
let countdownTimer = null;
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
    $('payWithBkash').disabled = true;
    $('chosen').textContent = '';
    $('checkoutAppointment').textContent = date.value || 'Choose a date and time';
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
        <div class="actions"><span class="tag">${esc(payment.mode === 'demo' && payment.status === 'Paid' ? 'Simulated · Paid (Demo Only)' : payment.status)}</span>
            ${['Paid', 'PaidUnbooked'].includes(payment.status) ? `<button type="button" class="secondary" data-receipt="${esc(payment.id)}">Print receipt</button>` : ''}</div>
    </div>`).join('') || '<p class="muted">No checkout transactions yet.</p>';
}

async function sessions() {
    const [upcoming, history] = await Promise.all([
        A.apiFetch('/consultations/upcoming'),
        A.apiFetch('/consultations/history')
    ]);
    $('upcomingConsultations').innerHTML = upcoming.map(consultation => consultationCard(consultation, false)).join('')
        || '<p class="muted">No upcoming consultations.</p>';
    $('consultationHistory').innerHTML = history.map(consultation => consultationCard(consultation, true)).join('')
        || '<p class="muted">No consultation history yet.</p>';
    updateCountdowns();
    if (!countdownTimer) countdownTimer = setInterval(updateCountdowns, 1000);
}

function dhakaDateTime(value) {
    return new Intl.DateTimeFormat('en-BD', {
        timeZone: 'Asia/Dhaka',
        dateStyle: 'medium',
        timeStyle: 'short'
    }).format(new Date(value));
}

function consultationCard(consultation, historical) {
    const active = ['Scheduled', 'Waiting', 'Rescheduled'].includes(consultation.status)
        && ['Waiting', 'Confirmed'].includes(consultation.appointmentStatus);
    const windowLink = `/telemedicine/consultation-room.html?id=${encodeURIComponent(consultation.id)}`;
    const joinLabel = consultation.canJoin ? 'Join Consultation' : 'Open Medicare waiting room';
    return `<article class="consultation-card">
        <img src="/images/doctor-placeholder.svg" alt="Profile illustration for ${esc(consultation.doctorName)}">
        <div>
            <h3>${esc(consultation.doctorName)} · ${esc(consultation.specialty)}</h3>
            <p>Appointment ID: <strong>${esc(consultation.appointmentId)}</strong></p>
            <p>${esc(dhakaDateTime(consultation.scheduledAt))} · ${esc(consultation.durationMinutes)} minutes</p>
            <p>Fee: ৳${esc(consultation.fee)} · Payment: ${esc(consultation.paymentStatus)}</p>
            <p>Consultation: <strong>${esc(consultation.status)}</strong> · Appointment: ${esc(consultation.appointmentStatus)}</p>
            ${historical ? '' : `<p class="consultation-countdown" data-countdown="${esc(consultation.scheduledAt)}" data-consultation-status="${esc(consultation.status)}"></p>`}
            ${consultation.doctorJoinedAt && !historical ? '<p class="muted">Doctor connected to the Jitsi room.</p>' : ''}
            <div class="actions">
                ${historical ? '' : `<a class="btn ${consultation.canJoin ? '' : 'secondary'}" href="${windowLink}">${joinLabel}</a>`}
                ${active && !historical ? `<button type="button" class="secondary" data-reschedule="${esc(consultation.appointmentId)}" data-doctor="${esc(consultation.doctorId)}">Reschedule</button>
                    <button type="button" class="secondary" data-cancel="${esc(consultation.id)}">Cancel appointment</button>` : ''}
                ${historical && consultation.status === 'Completed' ? `<button type="button" class="secondary" data-prescription="${esc(consultation.appointmentId)}">View prescription</button>` : ''}
            </div>
        </div>
    </article>`;
}

function updateCountdowns() {
    document.querySelectorAll('[data-countdown]').forEach(element => {
        const remaining = Date.parse(element.dataset.countdown) - Date.now();
        if (!Number.isFinite(remaining)) {
            element.textContent = 'Scheduled time unavailable';
            return;
        }
        if (element.dataset.consultationStatus === 'In Progress') {
            element.textContent = 'Consultation in progress';
            return;
        }
        if (remaining <= 0) {
            element.textContent = 'Your consultation is scheduled to start now.';
            return;
        }
        const seconds = Math.floor(remaining / 1000);
        const days = Math.floor(seconds / 86400);
        const hours = Math.floor(seconds % 86400 / 3600);
        const minutes = Math.floor(seconds % 3600 / 60);
        const rest = seconds % 60;
        element.textContent = `Your consultation starts in: ${String(days).padStart(2, '0')} Days : ${String(hours).padStart(2, '0')} Hours : ${String(minutes).padStart(2, '0')} Minutes : ${String(rest).padStart(2, '0')} Seconds`;
    });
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
            <p>Payment receipt · ${safe(receipt.status)}</p>
            ${receipt.mode === 'demo' ? `<p class="demo-receipt-warning">${safe(receipt.verificationLabel)}. This receipt is for an academic demonstration only.</p>` : ''}
            <dl>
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
    $('paymentMode').textContent = demoMode ? 'Academic payment simulator' : 'Authorized bKash sandbox';
    $('payWithBkash').textContent = demoMode ? 'Start Demo Payment' : 'Pay with bKash';
    $('paymentHelp').textContent = demoMode
        ? 'Academic simulator only. It never requests wallet credentials or processes real money.'
        : 'Authorized sandbox checkout opens only the genuine bKash-hosted payment page.';
    $('paymentMethods').innerHTML = '<legend>Select a payment method</legend>' + result.methods.map((method, index) => `<label class="wallet ${method.id.toLowerCase().includes('bkash') ? 'bkash' : 'nagad'}">
        <input type="radio" name="wallet" value="${esc(method.id)}" ${index === 0 ? 'required' : ''}>
        <b>${esc(method.id.includes('bKash') ? 'bKash' : 'Nagad')}</b><small>${esc(method.label)}</small>
    </label>`).join('');
    $('paymentMethods').querySelectorAll('input').forEach(input => input.required = true);
}

async function loadPresentationDemoOptions() {
    const options = await A.apiFetch('/consultations/demo-options');
    presentationDemoDoctors = options.enabled ? options.doctors : [];
    $('createPresentationDemo').hidden = !options.enabled;
    $('presentationDemoHelp').hidden = !options.enabled;
    updatePresentationDemoButton();
}

function updatePresentationDemoButton() {
    const button = $('createPresentationDemo');
    if (!button.hidden) {
        button.disabled = !presentationDemoDoctors.some(doctor => doctor.id === doctorId);
        $('presentationDemoHelp').textContent = button.disabled
            ? 'Select an authorized presentation doctor (Dr. Rahman) to create the short demo appointment.'
            : 'Fictional presentation appointment starts in about three minutes and still uses the Medicare demo-code verification.';
    }
}

async function loadReminderPreference() {
    const preference = await A.apiFetch('/consultations/reminders');
    $('consultationReminder').value = preference.enabled ? String(preference.reminderMinutes) : 'off';
}

async function showAcademicDemoChallenge(intent) {
    const doctor = doctors.find(item => item.id === intent.doctorId);
    const appointment = `${intent.date} at ${intent.startTime} (Asia/Dhaka)`;
    const details = `${doctor?.full_name || 'Medicare doctor'} · ${appointment} · Consultation fee: ৳${intent.amount}`;
    const challenge = await A.apiFetch(`/v7/payments/${encodeURIComponent(intent.id)}/demo-code`, {
        method: 'POST',
        body: JSON.stringify({})
    });
    $('demoPendingDetails').textContent = details;
    $('demoWalletIdentifier').textContent = challenge.walletIdentifier;
    $('demoVerificationCode').textContent = challenge.verificationCode;
    $('demoCodeInput').value = '';
    $('demoCodeInput').disabled = false;
    $('verifyDemoCode').disabled = false;
    $('demoVerifyMessage').textContent = `Code expires in ${challenge.expiresInSeconds} seconds.`;
    $('demoPaymentSuccess').hidden = true;
    $('demoTransactionId').textContent = '';
    $('printDemoReceipt').hidden = true;
    $('demoPending').hidden = false;
    $('message').textContent = 'Academic demo payment started. Verify the displayed demo code to confirm the appointment.';
}

$('specialty').onchange = drawDoctors;
$('doctors').onclick = event => {
    const button = event.target.closest('[data-id]');
    if (!button) return;
    doctorId = button.dataset.id;
    const doctor = doctors.find(item => item.id === doctorId);
    $('selected').textContent = doctor.full_name;
    $('checkoutDoctor').textContent = doctor.full_name;
    $('fee').textContent = '৳' + doctor.consultationFee;
    updatePresentationDemoButton();
    loadSlots();
    $('booking').scrollIntoView({ behavior: 'smooth' });
};
async function startPresentationDemo() {
    if (!presentationDemoDoctors.some(doctor => doctor.id === doctorId)) return;
    $('createPresentationDemo').disabled = true;
    try {
        currentIntent = await A.apiFetch('/consultations/demo', {
            method: 'POST',
            body: JSON.stringify({ doctorId })
        });
        await paymentHistory();
        await showAcademicDemoChallenge(currentIntent);
    } catch (e) {
        $('message').textContent = e.message;
    } finally {
        updatePresentationDemoButton();
    }
}
$('createPresentationDemo').onclick = () => startPresentationDemo();
date.onchange = loadSlots;
$('slots').onclick = event => {
    const button = event.target.closest('[data-time]');
    if (!button || button.disabled) return;
    selectedTime = button.dataset.time;
    $('chosen').textContent = 'Selected: ' + date.value + ' at ' + selectedTime;
    $('checkoutAppointment').textContent = date.value + ' at ' + selectedTime + ' (Bangladesh time)';
    $('submit').disabled = false;
    $('payWithBkash').disabled = false;
};

async function startPayment(methodOverride) {
    if (!doctorId || !selectedTime) return;
    if (methodOverride) {
        if (!date.reportValidity() || !$('reason').reportValidity()) return;
    }
    $('submit').disabled = true;
    $('payWithBkash').disabled = true;
    try {
        currentIntent = await A.apiFetch('/v7/payments', {
            method: 'POST',
            body: JSON.stringify({
                doctorId,
                date: date.value,
                startTime: selectedTime,
                complaints: $('reason').value,
                method: methodOverride || new FormData($('book')).get('wallet')
            })
        });
        await paymentHistory();
        if (currentIntent.mode === 'sandbox') {
            location.assign(currentIntent.checkoutURL);
            return;
        }
        const doctor = doctors.find(item => item.id === currentIntent.doctorId);
        const appointment = `${currentIntent.date} at ${currentIntent.startTime} (Bangladesh time)`;
        const details = `${doctor?.full_name || 'Medicare doctor'} · ${appointment} · Consultation fee: ৳${currentIntent.amount}`;
        const academicDemo = currentIntent.method === 'Demo bKash' && currentIntent.mode === 'demo';
        $('demoPending').hidden = true;
        if (academicDemo) {
            await showAcademicDemoChallenge(currentIntent);
            return;
        }
        $('payTitle').textContent = currentIntent.method + ' local demo checkout';
        $('payDetails').textContent = details;
        $('paySuccess').textContent = 'Simulate Payment Success (Demo Only)';
        dialog.showModal();
    } catch (e) {
        $('message').textContent = e.message;
        await loadSlots();
    }
}

$('book').onsubmit = async event => {
    event.preventDefault();
    await startPayment();
};
$('payWithBkash').onclick = () => startPayment(demoMode ? 'Demo bKash' : 'bKash');
$('verifyDemoCode').onclick = async () => {
    if (!currentIntent) return;
    const button = $('verifyDemoCode');
    button.disabled = true;
    try {
        const result = await A.apiFetch(`/v7/payments/${encodeURIComponent(currentIntent.id)}/demo-verify`, {
            method: 'POST',
            body: JSON.stringify({ code: $('demoCodeInput').value.trim() })
        });
        demoReceiptPaymentId = currentIntent.id;
        $('demoPaymentSuccess').hidden = false;
        $('demoTransactionId').textContent = `Transaction ID: ${result.transactionId}`;
        $('demoVerifyMessage').textContent = 'Demo code verified. The appointment is confirmed in Medicare.';
        $('demoCodeInput').disabled = true;
        $('printDemoReceipt').hidden = false;
        currentIntent = null;
        await Promise.all([sessions(), paymentHistory()]);
    } catch (e) {
        $('demoVerifyMessage').textContent = e.message;
    } finally {
        button.disabled = false;
    }
};
$('printDemoReceipt').onclick = () => {
    if (demoReceiptPaymentId) printReceipt(demoReceiptPaymentId).catch(error);
};

async function finishDemo(outcome) {
    if (!currentIntent) return;
    const buttons = [...dialog.querySelectorAll('button'), ...$('demoPending').querySelectorAll('button')];
    for (const button of buttons) button.disabled = true;
    try {
        const academicDemo = currentIntent.method === 'Demo bKash' && currentIntent.mode === 'demo';
        const result = await A.apiFetch('/v7/payments/' + encodeURIComponent(currentIntent.id), {
            method: 'POST',
            body: JSON.stringify({ outcome })
        });
        $('message').textContent = outcome === 'success'
            ? academicDemo
                ? 'Simulated payment confirmed. This is not verified by bKash. Demo transaction ID: ' + result.transactionId
                : 'Local demo payment successful. Reference: ' + result.transactionId
            : outcome === 'failure' ? 'Local demo payment failed.' : 'Local demo checkout cancelled.';
        if (outcome === 'success') $('reason').value = '';
    } catch (e) {
        $('message').textContent = e.message;
    } finally {
        currentIntent = null;
        if (dialog.open) dialog.close();
        $('demoPending').hidden = true;
        for (const button of buttons) button.disabled = false;
        await Promise.allSettled([loadSlots(), sessions(), paymentHistory()]);
    }
}

$('paySuccess').onclick = () => finishDemo('success');
$('cancelPendingPayment').onclick = () => finishDemo('cancel');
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
async function consultationListClick(event) {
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
    const prescription = event.target.closest('[data-prescription]');
    if (prescription) {
        location.href = '/workspace.html?mode=records';
        return;
    }
    const cancel = event.target.closest('[data-cancel]');
    if (!cancel || !confirm('Cancel appointment?')) return;
    try {
        await A.apiFetch('/consultations/' + encodeURIComponent(cancel.dataset.cancel) + '/cancel', {
            method: 'POST',
            body: JSON.stringify({})
        });
        await Promise.all([sessions(), loadSlots(), paymentHistory()]);
    } catch (e) {
        error(e);
    }
}
$('upcomingConsultations').onclick = consultationListClick;
$('consultationHistory').onclick = consultationListClick;
$('consultationReminder').onchange = async () => {
    try {
        const value = $('consultationReminder').value;
        await A.apiFetch('/consultations/reminders', {
            method: 'PUT',
            body: JSON.stringify({ enabled: value !== 'off', reminderMinutes: value === 'off' ? 30 : Number(value) })
        });
        $('consultationReminderMessage').textContent = 'Consultation reminder preference saved.';
    } catch (e) {
        $('consultationReminderMessage').textContent = e.message;
    }
};

async function initialize() {
    const [directory] = await Promise.all([
        A.apiFetch('/doctors'),
        loadPaymentOptions(),
        loadPresentationDemoOptions(),
        loadReminderPreference(),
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
    updatePresentationDemoButton();
}

initialize().catch(error);
window.addEventListener('beforeunload', () => clearInterval(countdownTimer));
