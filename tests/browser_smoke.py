from playwright.sync_api import sync_playwright
import os

base = os.environ.get('MEDICARE_URL', 'http://127.0.0.1:8000')

with sync_playwright() as p:
    options = {'headless': True, 'args': ['--no-sandbox']}
    if os.path.exists('/usr/bin/chromium'):
        options['executable_path'] = '/usr/bin/chromium'
    browser = p.chromium.launch(**options)
    page = browser.new_page()
    page.set_default_timeout(6000)
    page.on('pageerror', lambda error: print('BROWSER ERROR', error, flush=True))
    page.on('console', lambda message: print('BROWSER CONSOLE', message.text, flush=True) if message.type == 'error' else None)

    def login(role, user, path):
        page.goto(base + '/login.html')
        page.select_option('#role', role)
        page.fill('#identifier', user)
        page.fill('#password', 'Demo123!')
        page.click('#loginButton')
        page.wait_for_url('**' + path)
        print('PASS landing', role, flush=True)

    login('patient', 'patient', '/health_tracker/health_tracker.html')
    page.wait_for_selector('#wellnessForm')
    page.wait_for_function("document.querySelector('#wellnessDate').value.length > 0 || document.querySelector('#wellnessMessage').textContent.length > 0")
    assert page.locator('#wellnessDate').input_value(), page.locator('#wellnessMessage').inner_text()
    today = page.locator('#wellnessDate').input_value()
    page.locator('#wellnessForm [name=mood]').select_option('Neutral')
    page.locator('#wellnessForm [name=sleepHours]').fill('7')
    page.locator('#wellnessSymptoms [value="Fever"]').check()
    page.locator('#wellnessForm [name=symptomSeverity]').select_option('Mild')
    page.click('#wellnessSaveButton')
    page.wait_for_function("document.querySelector('#wellnessMessage').textContent.length > 0")
    wellness_message = page.locator('#wellnessMessage').inner_text()
    assert wellness_message == 'Wellness check-in saved.', wellness_message

    # Reload restores today's log so this second save exercises same-day editing.
    page.reload()
    page.wait_for_selector('#wellnessForm')
    page.wait_for_function("document.querySelector('#wellnessDate').value.length > 0")
    page.locator('#wellnessForm [name=mood]').select_option('Calm')
    page.click('#wellnessSaveButton')
    page.wait_for_function("document.querySelector('#wellnessMessage').textContent.length > 0")
    wellness_message = page.locator('#wellnessMessage').inner_text()
    assert wellness_message == 'Wellness check-in saved.', wellness_message
    wellness = page.evaluate("CityCareAPI.apiFetch('/wellness')")
    assert len([row for row in wellness if row['logDate'] == today]) == 1
    assert next(row for row in wellness if row['logDate'] == today)['mood'] == 'Calm'

    page.click('[data-health-tab=labs]')
    page.select_option('#labTestPreset', label='HbA1c')
    page.fill('#labForm [name=resultValue]', '5.4')
    page.fill('#labForm [name=resultUnit]', '%')
    page.fill('#labForm [name=referenceRange]', 'As reported')
    page.fill('#labForm [name=testDate]', today)
    page.fill('#labForm [name=measurementSource]', 'Demo laboratory')
    page.click('#labSaveButton')
    page.get_by_text('Laboratory report saved.', exact=True).wait_for()

    page.click('[data-health-tab=daily]')
    page.check('#shareHealth')
    page.get_by_text('Sharing enabled for assigned doctors.', exact=True).wait_for()

    page.click('[data-health-tab=clinical]')
    page.wait_for_selector('#measure')
    page.fill('[name=pulse_bpm]', '73')
    page.click('#save')
    page.get_by_text('Measurements saved.', exact=True).wait_for()
    page.click('[data-health-tab=trends]')
    page.click('#customRangeToggle')
    page.fill('#customFrom', today)
    page.fill('#customTo', today)
    page.click('#applyCustomRange')
    page.wait_for_selector('#wellnessCharts .trend-card')

    page.click('[data-health-tab=history]')
    page.fill('#historySearch', '73')
    assert page.locator('#history .history-record').count() == 1
    with page.expect_download() as download:
        page.click('#exportCsv')
    assert download.value.suggested_filename == 'medicare-health-history.csv'
    assert page.locator('.med-nav').count() == 1
    page.locator('.med-nav').get_by_text('Medicine Reminder', exact=True).click()
    page.wait_for_selector('#dashboard')
    page.fill('#medicineName', 'Browser demo medicine')
    page.fill('#dosage', '1 tablet')
    page.fill('#medicineTime', '09:00')
    page.fill('#strength', 'Demo strength')
    page.click('#addTime')
    page.locator('#timeRows input').fill('18:00')
    page.click('#saveBtn')
    page.get_by_text('Medicine reminder saved.', exact=True).wait_for()
    assert page.locator('#medicineTable tr').filter(has_text='Browser demo medicine').count() == 2
    page.click('[data-calendar-view=month]')
    assert page.locator('#weekDays [data-date]').count() == 42
    page.click('#nextPeriod')
    assert page.locator('#calendarLabel').inner_text() != ''
    page.reload()
    page.wait_for_selector('#medicineTable tr')
    assert page.locator('#medicineTable tr').filter(has_text='Browser demo medicine').count() == 2
    assert page.locator('.med-nav').count() == 1
    page.locator('.med-nav').get_by_text('Telemedicine', exact=True).click()
    page.wait_for_selector('#doctors .doctor-card')
    visit = page.evaluate("""async()=>{const d=new Date();d.setDate(d.getDate()+8);const date=[d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-');const slots=await CityCareAPI.apiFetch('/slots?doctorId=DOC-002&date='+date);const slot=slots.slots.find(item=>item.available);if(!slot)throw Error('No demo telemedicine slot available');const intent=await CityCareAPI.apiFetch('/v7/payments',{method:'POST',body:JSON.stringify({doctorId:'DOC-002',date,startTime:slot.time,method:'Demo bKash'})});const challenge=await CityCareAPI.apiFetch('/v7/payments/'+encodeURIComponent(intent.id)+'/demo-code',{method:'POST',body:JSON.stringify({})});return CityCareAPI.apiFetch('/v7/payments/'+encodeURIComponent(intent.id)+'/demo-verify',{method:'POST',body:JSON.stringify({code:challenge.verificationCode})})}""")
    print('PASS wellness same-day update, labs, clinical measurements, trends/history/export, reminder and telemedicine', flush=True)

    login('doctor', 'rahman', '/digital_prescription/doctor_dashboard.html')
    page.goto(base + '/consultations.html')
    page.locator('[data-filter=upcoming]').click()
    visit_row = page.locator('.consultation-card').filter(has_text=visit['uniqueId'])
    visit_row.wait_for()
    assert visit_row.get_by_role('button', name='Start Consultation').is_disabled()
    visit_row.get_by_role('link', name='Open Medicare waiting room').click()
    page.wait_for_url('**/telemedicine/consultation-room.html?id=*')
    page.wait_for_selector('#join[disabled]')

    page.goto(base + '/workspace.html?mode=care&visit=' + visit['uniqueId'])
    page.wait_for_selector('[data-shared-health]')
    shared = page.locator('[data-shared-health]')
    assert 'Calm' in shared.inner_text()
    assert 'HbA1c' in shared.inner_text()
    assert '73 bpm' in shared.inner_text()
    print('PASS doctor sees only opted-in shared wellness, lab and clinical records', flush=True)

    login('receptionist', 'receptionist', '/workspace.html?mode=care')
    page.wait_for_selector('#queueList')
    page.click('#billingTab')
    page.wait_for_selector('#invoice')
    page.locator('.med-nav').get_by_text('Register Patient', exact=True).click()
    page.wait_for_selector('#registration')
    print('PASS receptionist queue, billing and register navigation', flush=True)
    browser.close()
