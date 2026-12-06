const token = new URLSearchParams(location.search).get('token') || '';
if (!CityCareAPI.getToken()) {
    location.replace('/login.html?returnTo=' + encodeURIComponent(location.pathname + location.search));
} else if (CityCareAPI.getUser()?.role !== 'patient') {
    location.replace('/portal.html');
} else {
const A = CityCareAPI;
const $ = id => document.getElementById(id);
const esc = A.escapeHtml;
let sessionId = '';
let current = null;
let terminal = false;
let pollTimer = null;

function showStatus(status, message) {
    $('paymentStatus').dataset.state = status;
    $('paymentStatus').textContent = message;
    $('confirmPayment').disabled = status !== 'Pending' || !current?.canPay;
    $('cancelPayment').disabled = status !== 'Pending';
    $('printReceipt').hidden = status !== 'Completed';
    terminal = ['Completed', 'Failed', 'Cancelled', 'Expired'].includes(status);
    if (terminal) clearInterval(pollTimer);
}

function render(preview) {
    current = preview;
    sessionId = preview.sessionId;
    $('reference').textContent = preview.paymentReference;
    $('amount').textContent = `BDT ${Number(preview.amount).toFixed(2)}`;
    $('balance').textContent = `BDT ${Number(preview.balance).toFixed(2)}`;
    $('balanceAfter').textContent = `BDT ${Number(preview.balanceAfter).toFixed(2)}`;
    if (preview.status === 'Pending' && Number(preview.balance) < Number(preview.amount)) {
        showStatus('Pending', 'Insufficient virtual balance. No credits have been deducted.');
        $('confirmPayment').disabled = true;
        return;
    }
    const messages = {
        Pending: 'Review the amount, then confirm this fictional test payment.',
        Completed: 'Payment Successful · Medicare demo wallet transaction confirmed.',
        Failed: 'Payment Failed. No credits were deducted.',
        Cancelled: 'Payment Cancelled.',
        Expired: 'Payment Expired. Ask the desktop presenter to regenerate the QR code.'
    };
    showStatus(preview.status, messages[preview.status] || `Payment ${preview.status}.`);
}

async function refresh() {
    if (!token) throw new Error('This QR payment link is missing its authorization token.');
    const preview = await A.apiFetch('/demo-pay/preview?token=' + encodeURIComponent(token));
    render(preview);
}

$('confirmPayment').onclick = async () => {
    $('confirmPayment').disabled = true;
    showStatus('Processing', 'Payment Processing… verifying your Medicare demo wallet.');
    try {
        const result = await A.apiFetch('/demo-pay/confirm', {
            method: 'POST',
            body: JSON.stringify({ sessionId, token })
        });
        await refresh();
        if (result.status === 'Completed' && !result.consultationReady) {
            $('paymentStatus').textContent = 'Payment Successful. Appointment confirmed; Medicare will retry preparing the consultation room.';
        }
    } catch (e) {
        $('paymentStatus').textContent = e.message;
        if ([402, 409].includes(e.status)) await refresh().catch(error);
        else {
            $('confirmPayment').disabled = !current?.canPay;
            $('cancelPayment').disabled = false;
        }
    }
};

$('cancelPayment').onclick = async () => {
    if (!sessionId) return;
    $('cancelPayment').disabled = true;
    try {
        const result = await A.apiFetch(`/qr-payments/${encodeURIComponent(sessionId)}/cancel`, {
            method: 'POST',
            body: JSON.stringify({})
        });
        await refresh();
        if (result.status === 'Cancelled') showStatus('Cancelled', 'Payment Cancelled. No credits were deducted.');
    } catch (e) {
        $('paymentStatus').textContent = e.message;
        $('cancelPayment').disabled = false;
    }
};

$('printReceipt').onclick = async () => {
    const popup = window.open('', '_blank');
    if (!popup) {
        $('paymentStatus').textContent = 'Allow pop-ups to print the receipt.';
        return;
    }
    try {
        const receipt = await A.apiFetch(`/qr-payments/${encodeURIComponent(sessionId)}/receipt`);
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
        $('paymentStatus').textContent = e.message;
    }
};

async function initialize() {
    await refresh();
    if (!terminal) pollTimer = setInterval(() => refresh().catch(error), 2500);
}

function error(e) {
    $('paymentStatus').textContent = e.message;
}

initialize().catch(error);
window.addEventListener('beforeunload', () => clearInterval(pollTimer));
}
