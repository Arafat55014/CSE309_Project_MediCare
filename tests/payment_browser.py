from playwright.sync_api import sync_playwright
import os

base = os.environ.get('MEDICARE_URL', 'http://127.0.0.1:8000')

with sync_playwright() as p:
    options = {'headless': True, 'args': ['--no-sandbox']}
    if os.path.exists('/usr/bin/chromium'):
        options['executable_path'] = '/usr/bin/chromium'
    browser = p.chromium.launch(**options)
    desktop = browser.new_page()
    desktop.set_default_timeout(10000)
    desktop.on('pageerror', lambda error: print('DESKTOP BROWSER ERROR', error, flush=True))

    def login(page, username='patient'):
        if not page.url.startswith(base + '/login.html'):
            page.goto(base + '/login.html')
        page.select_option('#role', 'patient')
        page.fill('#identifier', username)
        page.fill('#password', 'Demo123!')
        page.click('#loginButton')

    login(desktop)
    desktop.wait_for_url('**/health_tracker/health_tracker.html')
    desktop.locator('.med-nav').get_by_text('Telemedicine', exact=True).click()
    desktop.wait_for_selector('#doctors .doctor-card')
    assert 'Academic Demo Mode' in desktop.locator('#paymentMode').inner_text()
    assert 'non-redeemable' in desktop.locator('#walletBalance').inner_text()
    assert desktop.locator('input[type=password]').count() == 0

    doctor = desktop.locator('#doctors .doctor-card').first
    doctor_name = doctor.locator('h3').inner_text()
    fee = doctor.locator('strong').first.inner_text()
    doctor.get_by_role('button', name='View slots').click()
    desktop.locator('#slots button:not([disabled])').first.click()
    desktop.wait_for_function("!document.querySelector('#startQrPayment').disabled")
    desktop.click('#startQrPayment')
    desktop.wait_for_url('**/telemedicine/qr-checkout.html?id=*')
    desktop.wait_for_selector('#paymentQr[src^="data:image/png;base64,"]')
    assert 'ACADEMIC DEMO MODE' in desktop.locator('.academic-label').inner_text()
    assert desktop.locator('#doctorName').inner_text() == doctor_name
    assert fee.replace('৳', 'BDT ') in desktop.locator('#amount').inner_text()
    assert 'Waiting for payment' in desktop.locator('#paymentStatus').inner_text()

    checkout = desktop.evaluate("JSON.parse(sessionStorage.getItem('medicareQrCheckout'))")
    assert checkout['paymentURL'].startswith(base + '/telemedicine/demo-pay.html?token=')
    assert checkout['qrDataUrl'].startswith('data:image/png;base64,')
    assert desktop.locator('#paymentUrl').inner_text() == checkout['paymentURL']
    assert desktop.locator('#openPaymentPage').get_attribute('href') == checkout['paymentURL']
    assert desktop.locator('#openPaymentPage').is_visible()
    assert desktop.locator('#copyPaymentLink').is_enabled()
    desktop.context.grant_permissions(['clipboard-read', 'clipboard-write'], origin=base)
    desktop.click('#copyPaymentLink')
    desktop.get_by_text('Payment link copied.', exact=True).wait_for()
    assert desktop.evaluate('navigator.clipboard.readText()') == checkout['paymentURL']

    mobile_context = browser.new_context(viewport={'width': 390, 'height': 844})
    mobile = mobile_context.new_page()
    mobile.set_default_timeout(10000)
    mobile.on('pageerror', lambda error: print('MOBILE BROWSER ERROR', error, flush=True))
    mobile.goto(checkout['paymentURL'])
    mobile.wait_for_url('**/login.html?returnTo=*')
    login(mobile)
    mobile.wait_for_url('**/telemedicine/demo-pay.html?token=*')
    mobile.wait_for_selector('#confirmPayment:not([disabled])')
    assert mobile.locator('.brand').inner_text() == '✚ Medicare Demo Wallet'
    assert checkout['paymentReference'] in mobile.locator('#reference').inner_text()
    assert 'BDT ' in mobile.locator('#amount').inner_text()
    assert 'Doctor' not in mobile.locator('main').inner_text()
    assert mobile.locator('input').count() == 0

    mobile.click('#confirmPayment')
    mobile.get_by_text('Payment Successful · Medicare demo wallet transaction confirmed.', exact=True).wait_for()
    desktop.get_by_text('Payment Successful', exact=False).wait_for()
    assert 'MEDQR-TXN-' in desktop.locator('#paymentStatus').inner_text()
    assert 'Jitsi consultation room is ready' in desktop.locator('#roomStatus').inner_text()

    state = desktop.evaluate("""async () => {
        const payments = await CityCareAPI.apiFetch('/qr-payments');
        const payment = payments.find(row => row.paymentReference === document.querySelector('#paymentReference').textContent);
        const overview = await CityCareAPI.apiFetch('/overview');
        const visit = overview.visits.find(row => row.uniqueId === payment.id || row.transactionId === payment.transactionId);
        const activity = await CityCareAPI.apiFetch('/demo-wallet/transactions');
        const consultation = await CityCareAPI.apiFetch('/consultations/upcoming');
        return {payment, visit, activity, consultation};
    }""")
    assert state['payment']['status'] == 'Completed'
    assert state['payment']['transactionId'].startswith('MEDQR-TXN-')
    assert any(item['status'] == 'Completed' for item in state['activity'])
    assert any(item['appointmentId'] == checkout['appointmentId'] for item in state['consultation'])

    with mobile.expect_popup() as popup_info:
        mobile.click('#printReceipt')
    receipt = popup_info.value
    receipt.wait_for_load_state()
    text = receipt.locator('body').inner_text()
    assert 'Academic simulation only. No real money was transferred.' in text
    assert state['payment']['transactionId'] in text
    assert 'Medicare QR Demo Wallet' in text
    print('PASS two-device Medicare QR checkout, authenticated virtual-wallet confirmation, desktop polling, persisted Jitsi appointment and printable demo receipt', flush=True)

    mobile_context.close()
    browser.close()
