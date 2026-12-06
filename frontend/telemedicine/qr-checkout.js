requireRole('patient');

const sessionId = new URLSearchParams(location.search).get('id');
const stored = (() => {
    try {
        return JSON.parse(sessionStorage.getItem('medicareQrCheckout') || 'null');
    } catch {
        return null;
    }
})();
let expiresAt = 0;
let pollTimer = null;
let countdownTimer = null;
let terminal = false;

function renderPaymentUrl(value) {
    const urlElement = $('paymentUrl');
    const openLink = $('openPaymentPage');
    const copyButton = $('copyPaymentLink');
    try {
        const url = new URL(value);
        const tokens = url.searchParams.getAll('token');
        if (!['http:', 'https:'].includes(url.protocol)
            || url.username || url.password || url.pathname !== '/telemedicine/demo-pay.html'
            || tokens.length !== 1 || !/^[A-Za-z0-9_-]{40,64}$/.test(tokens[0])) {
            throw new Error('Invalid Medicare payment link.');
        }
        urlElement.textContent = value;
        openLink.href = value;
        openLink.hidden = false;
        copyButton.disabled = false;
    } catch (e) {
        urlElement.textContent = e.message;
        openLink.hidden = true;
        copyButton.disabled = true;
    }
}

async function copyPaymentLink() {
    const value = $('paymentUrl').textContent;
    try {
        if (navigator.clipboard?.writeText) {
            try {
                await navigator.clipboard.writeText(value);
            } catch {
                const field = document.createElement('textarea');
                field.value = value;
                field.setAttribute('readonly', '');
                field.style.position = 'fixed';
                field.style.opacity = '0';
                document.body.append(field);
                field.select();
                const copied = document.execCommand('copy');
                field.remove();
                if (!copied) throw new Error('Clipboard access was denied.');
            }
        } else {
            const field = document.createElement('textarea');
            field.value = value;
            field.setAttribute('readonly', '');
            field.style.position = 'fixed';
            field.style.opacity = '0';
            document.body.append(field);
            field.select();
            const copied = document.execCommand('copy');
            field.remove();
            if (!copied) throw new Error('Clipboard access was denied.');
        }
        $('copyPaymentMessage').textContent = 'Payment link copied.';
    } catch {
        $('copyPaymentMessage').textContent = 'Copy was blocked. Select the decoded URL above and copy it manually.';
    }
}

function showStatus(status, message) {
    const element = $('paymentStatus');
    element.dataset.state = status;
    element.textContent = message;
    $('cancelPayment').hidden = status !== 'Pending';
    $('regenerateQr').hidden = !['Expired', 'Failed'].includes(status);
    $('printReceipt').hidden = status !== 'Completed';
}

function updateCountdown() {
    if (!expiresAt || terminal) return;
    const remaining = Math.max(0, Math.ceil((expiresAt - Date.now()) / 1000));
    $('countdown').textContent = `${Math.floor(remaining / 60)}:${String(remaining % 60).padStart(2, '0')}`;
    if (remaining === 0) {
        showStatus('Expired', 'Payment Expired. Regenerate a QR code to try again.');
        terminal = true;
        clearInterval(pollTimer);
    }
}

function renderSession(session) {
    $('doctorName').textContent = session.doctorName;
    $('appointmentTime').textContent = `${session.appointmentDate} at ${session.startTime} (Asia/Dhaka)`;
    $('amount').textContent = `BDT ${Number(session.amount).toFixed(2)}`;
    $('paymentReference').textContent = session.paymentReference;
    expiresAt = Date.parse(session.expiresAt);
    const messages = {
        Pending: 'Payment Processing · Waiting for payment confirmation…',
        Completed: `Payment Successful · Transaction ID: ${session.transactionId}`,
        Failed: 'Payment Failed. No credits were deducted.',
        Cancelled: 'Payment Cancelled.',
        Expired: 'Payment Expired. Regenerate a QR code to try again.'
    };
    showStatus(session.status, messages[session.status] || `Payment ${session.status}.`);
    if (session.status === 'Completed') {
        terminal = true;
        clearInterval(pollTimer);
        $('roomStatus').textContent = session.consultationReady
            ? 'The appointment is confirmed and the Jitsi consultation room is ready.'
            : 'The appointment is confirmed. Medicare will retry creating its consultation room; you can also retry now.';
        $('retryRoom').hidden = session.consultationReady;
    } else {
        $('roomStatus').textContent = '';
        $('retryRoom').hidden = true;
        if (['Failed', 'Cancelled', 'Expired'].includes(session.status)) {
            terminal = true;
            clearInterval(pollTimer);
        }
    }
    if (session.status === 'Pending') updateCountdown();
}

async function refreshStatus() {
    if (!sessionId) throw new Error('Payment session ID is missing.');
    const session = await A.apiFetch('/qr-payments/' + encodeURIComponent(sessionId));
    renderSession(session);
}

async function load() {
    if (!sessionId) throw new Error('Payment session ID is missing.');
    if (stored?.id === sessionId && stored.qrDataUrl) {
        $('paymentQr').src = stored.qrDataUrl;
        renderPaymentUrl(stored.paymentURL);
        renderSession(stored);
    } else {
        $('paymentUrl').textContent = 'Payment link unavailable in this browser session. Return to Telemedicine and create a new QR payment.';
    }
    await refreshStatus();
    if (!terminal) pollTimer = setInterval(() => refreshStatus().catch(error), 2000);
    countdownTimer = setInterval(updateCountdown, 1000);
}

$('cancelPayment').onclick = async () => {
    $('cancelPayment').disabled = true;
    try {
        await A.apiFetch(`/qr-payments/${encodeURIComponent(sessionId)}/cancel`, {
            method: 'POST',
            body: JSON.stringify({})
        });
        await refreshStatus();
    } catch (e) {
        error(e);
    } finally {
        $('cancelPayment').disabled = false;
    }
};

$('copyPaymentLink').onclick = copyPaymentLink;

$('regenerateQr').onclick = async () => {
    $('regenerateQr').disabled = true;
    try {
        const next = await A.apiFetch(`/qr-payments/${encodeURIComponent(sessionId)}/regenerate`, {
            method: 'POST',
            body: JSON.stringify({})
        });
        sessionStorage.setItem('medicareQrCheckout', JSON.stringify(next));
        location.replace('/telemedicine/qr-checkout.html?id=' + encodeURIComponent(next.id));
    } catch (e) {
        error(e);
    } finally {
        $('regenerateQr').disabled = false;
    }
};

$('printReceipt').onclick = async () => {
    const popup = window.open('', '_blank');
    if (!popup) {
        error(new Error('Allow pop-ups to print the receipt.'));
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
        error(e);
    }
};

$('retryRoom').onclick = async () => {
    $('retryRoom').disabled = true;
    try {
        await refreshStatus();
    } catch (e) {
        error(e);
    } finally {
        $('retryRoom').disabled = false;
    }
};

load().catch(error);
window.addEventListener('beforeunload', () => {
    clearInterval(pollTimer);
    clearInterval(countdownTimer);
});
