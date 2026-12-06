from playwright.sync_api import sync_playwright
import os

base = os.environ.get('MEDICARE_URL', 'http://127.0.0.1:8000')

with sync_playwright() as p:
    options = {'headless': True, 'args': ['--no-sandbox']}
    if os.path.exists('/usr/bin/chromium'):
        options['executable_path'] = '/usr/bin/chromium'
    browser = p.chromium.launch(**options)
    page = browser.new_page()
    page.set_default_timeout(8000)
    page.goto(base + '/login.html')
    page.select_option('#role', 'patient')
    page.fill('#identifier', 'patient')
    page.fill('#password', 'Demo123!')
    page.click('#loginButton')
    page.wait_for_url('**/health_tracker/health_tracker.html')
    page.locator('.med-nav').get_by_text('Telemedicine', exact=True).click()
    page.wait_for_selector('#doctors .doctor-card')
    assert page.locator('#paymentMode').inner_text() == 'Academic payment simulator'
    assert page.locator('#payWithBkash').inner_text() == 'Start Demo Payment'
    assert 'never requests wallet credentials' in page.locator('#paymentHelp').inner_text()
    assert page.locator('input[type=password]').count() == 0

    doctor = page.locator('#doctors .doctor-card').first
    doctor_name = doctor.locator('h3').inner_text()
    doctor.get_by_role('button', name='View slots').click()
    page.locator('#slots button:not([disabled])').first.click()
    page.fill('#reason', 'Fictional academic telemedicine payment demonstration')
    page.click('#payWithBkash')
    page.wait_for_selector('#demoPending:not([hidden])')

    details = page.locator('#demoPendingDetails').inner_text()
    assert doctor_name in details and 'Consultation fee: ৳' in details, details
    assert page.locator('#demoWalletIdentifier').inner_text() == 'MEDICARE-DEMO-WALLET-001'
    code = page.locator('#demoVerificationCode').inner_text()
    assert len(code) == 6 and code.isdigit()
    assert page.locator('#demoPaymentSuccess').is_hidden()

    page.fill('#demoCodeInput', '000000' if code != '000000' else '000001')
    page.click('#verifyDemoCode')
    page.get_by_text('The demo code does not match', exact=True).wait_for()
    assert page.locator('#demoPaymentSuccess').is_hidden()

    page.fill('#demoCodeInput', code)
    page.click('#verifyDemoCode')
    page.wait_for_selector('#demoPaymentSuccess:not([hidden])')
    transaction_text = page.locator('#demoTransactionId').inner_text()
    transaction_id = transaction_text.removeprefix('Transaction ID: ')
    assert transaction_id.startswith('TEST-'), transaction_id
    assert 'appointment is confirmed in Medicare' in page.locator('#demoVerifyMessage').inner_text()

    payment = page.evaluate("""async transactionId => {
        const payments = await CityCareAPI.apiFetch('/v7/payments');
        return payments.find(item => item.transactionId === transactionId);
    }""", transaction_id)
    assert payment and payment['status'] == 'Paid' and payment['mode'] == 'demo'
    visit = page.evaluate("""async transactionId => {
        const overview = await CityCareAPI.apiFetch('/overview');
        return overview.visits.find(item => item.transactionId === transactionId);
    }""", transaction_id)
    assert visit and visit['status'] == 'Confirmed' and visit['paymentStatus'] == 'Paid'

    with page.expect_popup() as popup_info:
        page.click('#printDemoReceipt')
    receipt = popup_info.value
    receipt.wait_for_load_state()
    assert 'academic demonstration only' in receipt.locator('body').inner_text()
    assert transaction_id in receipt.locator('body').inner_text()
    assert 'not verified by bKash' in receipt.locator('body').inner_text()
    print('PASS academic bKash simulator code verification, persisted payment, confirmed appointment and printable demo receipt', flush=True)
    browser.close()
