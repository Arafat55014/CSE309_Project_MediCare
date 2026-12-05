from playwright.sync_api import sync_playwright
import os
base=os.environ.get('MEDICARE_URL','http://127.0.0.1:8000')
with sync_playwright() as p:
 options={'headless':True,'args':['--no-sandbox']}
 if os.path.exists('/usr/bin/chromium'):options['executable_path']='/usr/bin/chromium'
 browser=p.chromium.launch(**options);page=browser.new_page();page.set_default_timeout(6000)
 def login(role,user,path):
  page.goto(base+'/login.html');page.select_option('#role',role);page.fill('#identifier',user);page.fill('#password','Demo123!');page.click('#loginButton');page.wait_for_url('**'+path);print('PASS landing',role,flush=True)
 login('patient','patient','/health_tracker/health_tracker.html');page.wait_for_selector('#measure');page.fill('[name=pulse_bpm]','73');page.click('#save');page.get_by_text('Measurements saved.',exact=True).wait_for();page.click('[data-days=1]');page.wait_for_selector('#summary .health-card');assert page.locator('.med-nav').count()==1;page.locator('.med-nav').get_by_text('Medicine Reminder',exact=True).click();page.wait_for_selector('#dashboard');assert page.locator('.med-nav').count()==1;page.locator('.med-nav').get_by_text('Telemedicine',exact=True).click();page.wait_for_selector('#doctors .doctor-card');print('PASS health form and telemedicine navigation',flush=True)
 login('doctor','sarah','/digital_prescription/doctor_dashboard.html');page.locator('.med-nav').get_by_text('Consultation Appointments',exact=True).click();page.wait_for_selector('#rows .item');page.locator('.med-nav').get_by_text('Schedule & Slots',exact=True).click();page.wait_for_selector('#times input');print('PASS doctor navigation',flush=True)
 login('receptionist','receptionist','/workspace.html?mode=care');page.wait_for_selector('#queueList');page.click('#billingTab');page.wait_for_selector('#invoice');page.locator('.med-nav').get_by_text('Register Patient',exact=True).click();page.wait_for_selector('#registration');print('PASS receptionist queue, billing and register navigation',flush=True);browser.close()
