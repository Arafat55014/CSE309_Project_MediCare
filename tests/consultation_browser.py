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
    page.on('pageerror', lambda error: print('BROWSER ERROR', error, flush=True))
    page.add_init_script("""
        window.__lastJitsi = null;
        window.JitsiMeetExternalAPI = class {
            constructor(domain, options) {
                window.__lastJitsi = { domain, options };
                this.listeners = {};
                this.frame = document.createElement('iframe');
            }
            getIFrame() { return this.frame; }
            addEventListener(name, callback) {
                this.listeners[name] = callback;
                if (name === 'videoConferenceJoined') setTimeout(callback, 0);
            }
            dispose() {}
        };
    """)

    def login(role, username, landing):
        page.goto(base + '/login.html')
        page.select_option('#role', role)
        page.fill('#identifier', username)
        page.fill('#password', 'Demo123!')
        page.click('#loginButton')
        page.wait_for_url('**' + landing)

    login('patient', 'patient', '/health_tracker/health_tracker.html')
    page.locator('.med-nav').get_by_text('Telemedicine', exact=True).click()
    page.wait_for_selector('#doctors .doctor-card')
    page.locator('#paymentMode').get_by_text('Academic payment simulator').wait_for()
    page.locator('#doctors .doctor-card').filter(has_text='Rahman').get_by_role(
        'button', name='View slots'
    ).click()
    demo_button = page.locator('#createPresentationDemo')
    demo_button.wait_for(state='visible')
    page.wait_for_function("!document.querySelector('#createPresentationDemo').disabled")
    page.click('#createPresentationDemo')
    page.wait_for_selector('#demoPending:not([hidden])')
    assert 'Fictional presentation appointment' in page.locator('#presentationDemoHelp').inner_text()
    assert 'Dr. Rahman' in page.locator('#demoPendingDetails').inner_text()
    code = page.locator('#demoVerificationCode').inner_text()
    assert len(code) == 6 and code.isdigit()
    page.fill('#demoCodeInput', code)
    page.click('#verifyDemoCode')
    page.wait_for_selector('#demoPaymentSuccess:not([hidden])')
    assert page.locator('#demoTransactionId').inner_text().startswith('Transaction ID: TEST-')
    assert page.locator('#upcomingConsultations').get_by_text('Scheduled', exact=False).count() > 0
    print('PASS patient creates and verifies the restricted scheduled presentation appointment', flush=True)

    consultation = page.evaluate("""async () => {
        const rows = await CityCareAPI.apiFetch('/consultations/upcoming');
        const item = rows.find(row => row.doctorId === 'DOC-002' && row.canJoin && row.status === 'Scheduled');
        return item && { id: item.id, appointmentId: item.appointmentId };
    }""")
    assert consultation
    appointment_id = consultation['appointmentId']
    page.locator(f'#upcomingConsultations a[href*="id={consultation["id"]}"]').click()
    page.wait_for_url('**/telemedicine/consultation-room.html?id=*')
    page.wait_for_selector('#join:not([disabled])')
    page.click('#join')
    page.wait_for_function("document.querySelector('#meetingArea').hidden === false")
    page.wait_for_function("document.querySelector('#message').textContent.includes('Connected to the Jitsi room.')")
    patient_room = page.evaluate('window.__lastJitsi')
    assert patient_room['domain'] == 'meet.jit.si'
    assert patient_room['options']['roomName'].startswith('Medicare-Consultation-')
    assert patient_room['options']['userInfo']['displayName'] == 'Medicare Patient'
    print('PASS patient waiting room releases only the authorized Jitsi session', flush=True)

    login('doctor', 'rahman', '/digital_prescription/doctor_dashboard.html')
    page.goto(base + '/consultations.html')
    page.locator('[data-filter=upcoming]').click()
    appointment = page.locator('.consultation-card').filter(has_text=appointment_id)
    appointment.wait_for()
    start = appointment.get_by_role('button', name='Start Consultation')
    assert not start.is_disabled()
    start.click()
    page.wait_for_url('**/telemedicine/consultation-room.html?id=*')
    page.wait_for_selector('#join:not([disabled])')
    page.click('#join')
    page.wait_for_function("document.querySelector('#meetingArea').hidden === false")
    page.wait_for_function("document.querySelector('#message').textContent.includes('Connected to the Jitsi room.')")
    doctor_room = page.evaluate('window.__lastJitsi')
    assert doctor_room['domain'] == patient_room['domain']
    assert doctor_room['options']['roomName'] == patient_room['options']['roomName']
    assert doctor_room['options']['userInfo']['displayName'] == 'Medicare Doctor'
    print('PASS assigned doctor sees the same scheduled room and joins through the Jitsi frame', flush=True)

    browser.close()
