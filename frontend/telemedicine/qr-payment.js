requireRole('patient');

let doctors = [];
let doctorId = '';
let selectedTime = '';
let presentationDoctors = [];
let countdownTimer = null;
const date = $('date');
const dateOffset = 6 * 60 * 60 * 1000;
date.min = new Date(Date.now() + dateOffset).toISOString().slice(0, 10);
date.value = new Date(Date.now() + dateOffset + 2 * 86400000).toISOString().slice(0, 10);

function drawDoctors() {
    $('doctors').innerHTML = doctors
        .filter(doctor => !$('specialty').value || doctor.specialty === $('specialty').value)
        .map(doctor => `<article class="doctor-card">
            <div class="avatar">${esc(doctor.full_name.replace('Dr. ', '').split(' ').map(part => part[0]).join(''))}</div>
            <h3>${esc(doctor.full_name)}</h3>
            <p>${esc(doctor.specialty)} · ${esc(doctor.qualification)}</p>
            <p><strong>৳${esc(doctor.consultationFee)}</strong> / consultation</p>
            <span class="tag">${esc(doctor.availability)}</span>
            <p><button type="button" data-id="${esc(doctor.id)}" ${doctor.availability === 'Unavailable' ? 'disabled' : ''}>View slots</button></p>
        </article>`).join('');
}

async function loadSlots() {
    selectedTime = '';
    $('startQrPayment').disabled = true;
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

async function loadWallet() {
    const wallet = await A.apiFetch('/demo-wallet');
    $('walletBalance').textContent = `BDT ${Number(wallet.balance).toFixed(2)} · non-redeemable`;
}

async function paymentHistory() {
    const [legacy, qr] = await Promise.all([
        A.apiFetch('/v7/payments'),
        A.apiFetch('/qr-payments')
    ]);
    const oldPayments = [...legacy].reverse().map(payment => `<div class="item">
        <div><strong>${esc(payment.method)} · ৳${esc(payment.amount)}</strong>
            <p class="muted">${esc(payment.date)} · ${esc(payment.startTime)} · ${esc(payment.transactionId || payment.id)}</p></div>
        <div class="actions"><span class="tag">${esc(payment.mode === 'demo' && payment.status === 'Paid' ? 'Simulated · Paid' : payment.status)}</span>
            ${['Paid', 'PaidUnbooked'].includes(payment.status) ? `<button type="button" class="secondary" data-receipt="${esc(payment.id)}">Print receipt</button>` : ''}</div>
    </div>`);
    const qrPayments = [...qr].map(payment => `<div class="item">
        <div><strong>Medicare QR Demo Wallet · ৳${esc(payment.amount)}</strong>
            <p class="muted">${esc(payment.appointmentDate)} · ${esc(payment.startTime)} · ${esc(payment.paymentReference)}</p></div>
        <div class="actions"><span class="tag">${esc(payment.status)}</span>
            ${payment.status === 'Completed' ? `<button type="button" class="secondary" data-qr-receipt="${esc(payment.id)}">Print demo receipt</button>` : ''}</div>
    </div>`);
    $('payments').innerHTML = [...qrPayments, ...oldPayments].join('') || '<p class="muted">No checkout transactions yet.</p>';
    const activity = await A.apiFetch('/demo-wallet/transactions');
    $('walletTransactions').innerHTML = activity.map(item => `<div class="item">
        <div><strong>${item.type === 'payment' ? 'QR payment' : 'Admin demo-balance reset'} · BDT ${Number(item.amount).toFixed(2)}</strong>
            <p class="muted">${esc(item.createdAt)} · ${esc(item.reference)}</p></div>
        <span class="tag">${esc(item.status)} · balance BDT ${Number(item.balanceAfter).toFixed(2)}</span>
    </div>`).join('') || '<p class="muted">No demo-wallet activity yet.</p>';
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

function saveCheckout(checkout) {
    sessionStorage.setItem('medicareQrCheckout', JSON.stringify(checkout));
    location.assign('/telemedicine/qr-checkout.html?id=' + encodeURIComponent(checkout.id));
}

async function startQrCheckout(presentationDemo = false) {
    if (!presentationDemo && (!doctorId || !selectedTime)) return;
    $('startQrPayment').disabled = true;
    $('createPresentationDemo').disabled = true;
    $('message').textContent = '';
    try {
        const checkout = presentationDemo
            ? await A.apiFetch('/qr-payments/presentation', {
                method: 'POST',
                body: JSON.stringify({ doctorId })
            })
            : await A.apiFetch('/qr-payments', {
                method: 'POST',
                body: JSON.stringify({ doctorId, date: date.value, startTime: selectedTime })
            });
        saveCheckout(checkout);
    } catch (e) {
        $('message').textContent = e.message;
        await loadSlots();
    } finally {
        $('startQrPayment').disabled = !doctorId || !selectedTime;
        updatePresentationDemoButton();
    }
}

function updatePresentationDemoButton() {
    const button = $('createPresentationDemo');
    if (button.hidden) return;
    button.disabled = !presentationDoctors.some(doctor => doctor.id === doctorId);
    $('presentationDemoHelp').textContent = button.disabled
        ? 'Select an authorized presentation doctor to create the short-notice appointment.'
        : 'Fictional presentation appointment; payment still uses the Medicare QR demo wallet.';
}

async function loadPresentationDemoOptions() {
    const options = await A.apiFetch('/consultations/demo-options');
    presentationDoctors = options.enabled ? options.doctors : [];
    $('createPresentationDemo').hidden = !options.enabled;
    $('presentationDemoHelp').hidden = !options.enabled;
    updatePresentationDemoButton();
}

async function printLegacyReceipt(id) {
    const popup = window.open('', '_blank');
    if (!popup) throw new Error('Allow pop-ups to print the receipt.');
    try {
        const receipt = await A.apiFetch('/v7/payments/' + encodeURIComponent(id) + '/receipt');
        popup.document.write(`<!doctype html><html lang="en"><meta charset="utf-8"><title>Medicare payment receipt</title>
            <style>body{font:16px Arial,sans-serif;max-width:680px;margin:40px auto;color:#18333b}h1{color:#087f78}dl{display:grid;grid-template-columns:180px 1fr;gap:12px}dt{font-weight:bold}@media print{button{display:none}}</style>
            <h1>Medicare payment receipt</h1><p>${esc(receipt.verificationLabel)}. Academic demonstration only.</p>
            <dl><dt>Receipt / transaction ID</dt><dd>${esc(receipt.receiptNumber)}</dd><dt>Doctor</dt><dd>${esc(receipt.doctorName)}</dd>
            <dt>Consultation</dt><dd>${esc(receipt.date)} at ${esc(receipt.startTime)}</dd><dt>Amount</dt><dd>৳${esc(receipt.amount)} ${esc(receipt.currency)}</dd></dl>
            <button onclick="window.print()">Print</button></html>`);
        popup.document.close();
        popup.focus();
        popup.print();
    } catch (e) {
        popup.close();
        throw e;
    }
}

async function printQrReceipt(id) {
    const popup = window.open('', '_blank');
    if (!popup) throw new Error('Allow pop-ups to print the receipt.');
    try {
        const receipt = await A.apiFetch('/qr-payments/' + encodeURIComponent(id) + '/receipt');
        popup.document.write(`<!doctype html><html lang="en"><meta charset="utf-8"><title>Medicare demo payment receipt</title>
            <style>body{font:16px Arial,sans-serif;max-width:680px;margin:40px auto;color:#18333b}h1{color:#087f78}.notice{padding:12px;background:#effaf7;border:1px solid #c9e6e0;border-radius:8px}dl{display:grid;grid-template-columns:180px 1fr;gap:12px}dt{font-weight:bold}@media print{button{display:none}}</style>
            <h1>✚ Medicare</h1><h2>Demo payment receipt</h2><p class="notice">${esc(receipt.note)}</p>
            <dl><dt>Payment reference</dt><dd>${esc(receipt.paymentReference)}</dd><dt>Simulated transaction ID</dt><dd>${esc(receipt.transactionId)}</dd>
            <dt>Patient</dt><dd>${esc(receipt.patientName)}</dd><dt>Doctor</dt><dd>${esc(receipt.doctorName)}</dd>
            <dt>Appointment</dt><dd>${esc(receipt.appointmentDate)} at ${esc(receipt.startTime)} (Asia/Dhaka)</dd>
            <dt>Consultation fee</dt><dd>BDT ${Number(receipt.amount).toFixed(2)}</dd><dt>Payment date</dt><dd>${esc(receipt.paidAt)}</dd>
            <dt>Status</dt><dd>${esc(receipt.status)}</dd><dt>Payment method</dt><dd>${esc(receipt.paymentMethod)}</dd></dl>
            <button onclick="window.print()">Print receipt</button></html>`);
        popup.document.close();
        popup.focus();
        popup.print();
    } catch (e) {
        popup.close();
        throw e;
    }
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
date.onchange = loadSlots;
$('slots').onclick = event => {
    const button = event.target.closest('[data-time]');
    if (!button || button.disabled) return;
    selectedTime = button.dataset.time;
    $('chosen').textContent = 'Selected: ' + date.value + ' at ' + selectedTime;
    $('checkoutAppointment').textContent = date.value + ' at ' + selectedTime + ' (Bangladesh time)';
    $('startQrPayment').disabled = false;
};
$('book').onsubmit = event => event.preventDefault();
$('startQrPayment').onclick = () => startQrCheckout();
$('createPresentationDemo').onclick = () => startQrCheckout(true);
$('payments').onclick = event => {
    const legacy = event.target.closest('[data-receipt]');
    const qr = event.target.closest('[data-qr-receipt]');
    if (legacy) printLegacyReceipt(legacy.dataset.receipt).catch(error);
    if (qr) printQrReceipt(qr.dataset.qrReceipt).catch(error);
};

async function consultationListClick(event) {
    const reschedule = event.target.closest('[data-reschedule]');
    if (reschedule) {
        const form = document.createElement('form');
        form.className = 'panel';
        form.innerHTML = '<label>New date<input type="date" required></label><label>Available time<select required></select></label><button>Save new slot</button>';
        reschedule.closest('.consultation-card').append(form);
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
        loadPresentationDemoOptions(),
        A.apiFetch('/consultations/reminders').then(preference => {
            $('consultationReminder').value = preference.enabled ? String(preference.reminderMinutes) : 'off';
        }),
        paymentHistory(),
        loadWallet(),
        sessions()
    ]);
    doctors = directory.doctors;
    for (const specialty of new Set(doctors.map(doctor => doctor.specialty))) {
        $('specialty').add(new Option(specialty, specialty));
    }
    drawDoctors();
    const preselected = new URLSearchParams(location.search).get('doctorId');
    if (doctors.some(doctor => doctor.id === preselected)) {
        doctorId = preselected;
        const doctor = doctors.find(item => item.id === doctorId);
        $('selected').textContent = doctor.full_name;
        $('checkoutDoctor').textContent = doctor.full_name;
        $('fee').textContent = '৳' + doctor.consultationFee;
        await loadSlots();
    }
    updatePresentationDemoButton();
}

initialize().catch(error);
window.addEventListener('beforeunload', () => clearInterval(countdownTimer));
