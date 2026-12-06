import datetime
import os
import requests

base = os.environ.get('MEDICARE_URL', 'http://127.0.0.1:8000') + '/api'


def call(headers, method, path, body=None, status=200):
    response = requests.request(method, base + path, headers=headers, json=body)
    assert response.status_code == status, (path, response.status_code, response.text)
    return response.json() if response.content else None


def login(role, username):
    result = call({}, 'POST', '/auth/login', {
        'role': role, 'identifier': username, 'password': 'Demo123!'
    })
    return {'Authorization': 'Bearer ' + result['token']}


patient = login('patient', 'patient')
doctor = login('doctor', 'rahman')
other_doctor = login('doctor', 'sarah')
receptionist = login('receptionist', 'receptionist')

options = call(patient, 'GET', '/consultations/demo-options')
assert options['enabled'] is True
assert any(item['id'] == 'DOC-002' for item in options['doctors'])
assert not any(item['id'] == 'DOC-001' for item in options['doctors'])
call(receptionist, 'POST', '/consultations/demo', {'doctorId': 'DOC-002'}, 403)

unlisted = call({}, 'POST', '/auth/signup', {
    'fullName': 'Fictional Test Patient',
    'email': 'consultation-smoke@example.test',
    'password': 'DemoPassword123!'
})
unlisted_headers = {'Authorization': 'Bearer ' + unlisted['token']}
assert call(unlisted_headers, 'GET', '/consultations/demo-options')['enabled'] is False
call(unlisted_headers, 'POST', '/consultations/demo', {'doctorId': 'DOC-002'}, 403)

demo_intent = call(patient, 'POST', '/consultations/demo', {'doctorId': 'DOC-002'})
assert demo_intent['presentationDemo'] is True
challenge = call(patient, 'POST', f"/v7/payments/{demo_intent['id']}/demo-code", {})
assert challenge['walletIdentifier'] == 'MEDICARE-DEMO-WALLET-001'
assert len(challenge['verificationCode']) == 6
wrong_code = '000000' if challenge['verificationCode'] != '000000' else '000001'
call(patient, 'POST', f"/v7/payments/{demo_intent['id']}/demo-verify", {
    'code': wrong_code
}, 400)
demo_visit = call(patient, 'POST', f"/v7/payments/{demo_intent['id']}/demo-verify", {
    'code': challenge['verificationCode']
})
demo_consultation = next(
    item for item in call(patient, 'GET', '/consultations/upcoming')
    if item['appointmentId'] == demo_visit['uniqueId']
)
assert demo_consultation['status'] == 'Scheduled'
assert demo_consultation['paymentStatus'] == 'Demo Paid'
demo_utc_start = datetime.datetime.fromisoformat(
    demo_consultation['scheduledAt'].replace('Z', '+00:00')
)
demo_expected_start = datetime.datetime.fromisoformat(
    f"{demo_visit['date']}T{demo_visit['startTime']}:00+06:00"
).astimezone(datetime.timezone.utc)
assert demo_utc_start == demo_expected_start
assert not any(key in demo_consultation for key in ('meetingURL', 'meetingRoomId'))
assert call(patient, 'GET', f"/consultations/{demo_consultation['id']}/status")['canJoin']
call(other_doctor, 'GET', f"/consultations/{demo_consultation['id']}/status", status=404)
call(receptionist, 'GET', f"/consultations/{demo_consultation['id']}/status", status=404)

patient_join = call(patient, 'POST', f"/consultations/{demo_consultation['id']}/join", {})
assert patient_join['meetingProvider'] == 'jitsi'
assert patient_join['meetingURL'].startswith('https://meet.jit.si/')
assert 'patient' not in patient_join['meetingURL'].lower()
assert patient_join['status'] == 'Waiting'
doctor_join = call(doctor, 'POST', f"/consultations/{demo_consultation['id']}/join", {})
assert doctor_join['meetingURL'] == patient_join['meetingURL']
assert doctor_join['status'] == 'In Progress'
call(patient, 'POST', f"/consultations/{demo_consultation['id']}/presence", {'event': 'joined'})
call(doctor, 'POST', f"/consultations/{demo_consultation['id']}/presence", {'event': 'joined'})
completed = call(doctor, 'POST', f"/consultations/{demo_consultation['id']}/end", {})
assert completed['status'] == 'Completed'
assert completed['appointmentStatus'] == 'Completed'
call(patient, 'POST', f"/consultations/{demo_consultation['id']}/join", {}, 409)

doctor_visits = call(doctor, 'GET', '/clinic/visits')
demo_row = next(item for item in doctor_visits if item['uniqueId'] == demo_visit['uniqueId'])
demo_row['prescriptionState'] = 'Final'
demo_row['diagnosis'] = ['Fictional consultation smoke-test diagnosis']
demo_row['prescribedMedicines'] = [{
    'name': 'Fictional demonstration item', 'dosage': 'Example only'
}]
call(doctor, 'PUT', '/clinic/visits', [demo_row])
patient_visits = call(patient, 'GET', '/clinic/visits')
assert any(item['uniqueId'] == demo_visit['uniqueId']
           and item.get('prescribedMedicines') for item in patient_visits)
assert any(item['id'] == demo_consultation['id']
           for item in call(patient, 'GET', '/consultations/history'))
events = call(patient, 'GET', f"/consultations/{demo_consultation['id']}/events")
assert [item['type'] for item in events].count('Completed') == 1
assert 'Patient Joined' in [item['type'] for item in events]
assert 'Doctor Joined' in [item['type'] for item in events]
payment = next(item for item in call(patient, 'GET', '/v7/payments')
               if item.get('visitId') == demo_visit['uniqueId'])
assert payment['status'] == 'Paid' and payment['presentationDemo'] is True
assert payment['transactionId'].startswith('TEST-')

tomorrow = (datetime.date.today() + datetime.timedelta(days=30)).isoformat()
slots = call(patient, 'GET', f'/slots?doctorId=DOC-002&date={tomorrow}')['slots']
slot = next(item['time'] for item in slots if item['available'])
intent = call(patient, 'POST', '/v7/payments', {
    'doctorId': 'DOC-002', 'date': tomorrow, 'startTime': slot, 'method': 'Demo bKash'
})
normal_challenge = call(patient, 'POST', f"/v7/payments/{intent['id']}/demo-code", {})
normal_visit = call(patient, 'POST', f"/v7/payments/{intent['id']}/demo-verify", {
    'code': normal_challenge['verificationCode']
})
normal_consultation = next(
    item for item in call(patient, 'GET', '/consultations/upcoming')
    if item['appointmentId'] == normal_visit['uniqueId']
)
assert normal_consultation['canJoin'] is False
call(patient, 'POST', f"/consultations/{normal_consultation['id']}/join", {}, 409)
call(doctor, 'POST', f"/consultations/{normal_consultation['id']}/start", {}, 409)

other_date = (datetime.date.today() + datetime.timedelta(days=31)).isoformat()
call(patient, 'PATCH', f"/appointments/{normal_visit['uniqueId']}", {
    'action': 'reschedule', 'date': other_date, 'startTime': slot
})
rescheduled = call(patient, 'GET', f"/consultations/{normal_consultation['id']}/status")
assert rescheduled['status'] == 'Rescheduled'
rescheduled_utc_start = datetime.datetime.fromisoformat(
    rescheduled['scheduledAt'].replace('Z', '+00:00')
)
expected_rescheduled_start = datetime.datetime.fromisoformat(
    f'{other_date}T{slot}:00+06:00'
).astimezone(datetime.timezone.utc)
assert rescheduled_utc_start == expected_rescheduled_start
reschedule_events = call(patient, 'GET', f"/consultations/{normal_consultation['id']}/events")
assert any(event['type'] == 'Rescheduled' and event['previousScheduledAt']
           for event in reschedule_events)
call(patient, 'PATCH', f"/appointments/{normal_visit['uniqueId']}", {'action': 'cancel'})
assert call(patient, 'GET', f"/consultations/{normal_consultation['id']}/status")['status'] == 'Cancelled'

saved_preference = call(patient, 'PUT', '/consultations/reminders', {
    'enabled': False, 'reminderMinutes': 45
})
assert saved_preference['enabled'] is False and saved_preference['reminderMinutes'] == 45
assert call(patient, 'GET', '/consultations/reminders') == saved_preference

print('PASS scheduled consultation ownership, payment, Jitsi room authorization, lifecycle, history, prescription, rescheduling, cancellation and reminders')
