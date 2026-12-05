import datetime
import os
from playwright.sync_api import sync_playwright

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
    page.goto(base + '/telemedicine/patient.html')
    page.wait_for_selector('#doctors .doctor-card')
    page.get_by_text('Local demo mode', exact=True).wait_for()
    assert page.locator('.med-nav').count() == 1
    assert page.locator('input[type=password]').count() == 0

    doctor = page.locator('.doctor-card').filter(has_text='Dr. Sarah Ahmed')
    doctor.get_by_role('button', name='View slots').click()
    date = (datetime.date.today() + datetime.timedelta(days=14)).isoformat()
    page.fill('#date', date)
    page.locator('#slots button:not([disabled])').first.wait_for()
    page.locator('#slots button:not([disabled])').first.click()
    page.fill('#reason', 'Browser test only')
    page.locator('input[name=wallet][value="Demo bKash"]').check()
    page.click('#submit')
    page.wait_for_selector('#paymentDialog[open]')
    assert 'local demo checkout' in page.locator('#payTitle').inner_text().lower()
    page.click('#paySuccess')
    page.get_by_text('Local demo payment successful.', exact=False).wait_for()
    page.locator('#payments [data-receipt]').first.wait_for()
    assert page.locator('#sessions').get_by_text('Confirmed').count() > 0

    with page.expect_popup() as popup_info:
        page.locator('#payments [data-receipt]').first.click()
    receipt = popup_info.value
    receipt.get_by_text('Medicare payment receipt', exact=True).wait_for()
    assert receipt.get_by_text('Payment method', exact=True).count() == 1
    print('PASS provider-safe local demo checkout, confirmed appointment, and printable receipt', flush=True)
    browser.close()
