import datetime
import json
import os
import pathlib
import re
import socket
import subprocess
import threading
import time
import urllib.parse
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import requests

root = pathlib.Path(__file__).resolve().parents[1]
state_lock = threading.Lock()
remote_rows = {}


class SupabaseMock(BaseHTTPRequestHandler):
    def do_GET(self):
        parsed = urllib.parse.urlparse(self.path)
        if not parsed.path.startswith('/rest/v1/'):
            self.send_error(404)
            return
        table = parsed.path.rsplit('/', 1)[-1]
        query = urllib.parse.parse_qs(parsed.query)
        offset = int(query.get('offset', ['0'])[0])
        limit = int(query.get('limit', ['1000'])[0])
        with state_lock:
            rows = list(remote_rows.get(table, []))[offset:offset + limit]
        body = json.dumps(rows).encode()
        self.send_response(200)
        self.send_header('Content-Type', 'application/json')
        self.send_header('Content-Length', str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_POST(self):
        parsed = urllib.parse.urlparse(self.path)
        if not parsed.path.startswith('/rest/v1/'):
            self.send_error(404)
            return
        size = int(self.headers['Content-Length'])
        incoming = json.loads(self.rfile.read(size))
        if '/rpc/' in parsed.path:
            result = self.call_rpc(parsed.path.rsplit('/', 1)[-1], incoming)
            body = json.dumps(result).encode()
            self.send_response(200)
            self.send_header('Content-Type', 'application/json')
            self.send_header('Content-Length', str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            return
        table = parsed.path.rsplit('/', 1)[-1]
        query = urllib.parse.parse_qs(parsed.query)
        conflict = query.get('on_conflict', ['id'])[0]
        key = conflict.split(',')[0]
        with state_lock:
            rows = remote_rows.setdefault(table, [])
            for row in incoming:
                index = next((i for i, current in enumerate(rows) if current.get(key) == row.get(key)), None)
                if index is None:
                    rows.append(row)
                else:
                    rows[index] = {**rows[index], **row}
        self.send_response(201)
        self.send_header('Content-Length', '0')
        self.end_headers()

    def call_rpc(self, name, args):
        now = datetime.datetime.now(datetime.timezone.utc).isoformat()

        def find(table, **criteria):
            return next((row for row in remote_rows.get(table, []) if all(row.get(key) == value for key, value in criteria.items())), None)

        def insert(table, row, key='id'):
            rows = remote_rows.setdefault(table, [])
            index = next((i for i, current in enumerate(rows) if current.get(key) == row.get(key)), None)
            if index is None:
                rows.append(row)
            else:
                rows[index] = row

        with state_lock:
            if name in ('create_demo_qr_payment', 'regenerate_demo_qr_payment'):
                regenerate = name == 'regenerate_demo_qr_payment'
                patient_id = args.get('p_patient_id')
                if regenerate:
                    old = find('payment_sessions', id=args['p_old_session_id'], patient_id=patient_id)
                    visit = find('appointments', unique_id=old['appointment_id']) if old else None
                    if not old or old['status'] not in ('Expired', 'Failed') or not visit:
                        return {'status': 'not_found'}
                    appointment_id = visit['unique_id']
                    amount = old['amount']
                    doctor = find('doctors', id=visit['doctor_id'])
                    patient = find('users', id=patient_id, role='patient')
                else:
                    appointment_id = args['p_appointment_id']
                    patient = find('users', id=patient_id, role='patient')
                    doctor = find('doctors', id=args['p_doctor_id'])
                    amount = doctor['consultation_fee'] if doctor else None
                    if not patient:
                        return {'status': 'invalid_patient'}
                    if not doctor:
                        return {'status': 'doctor_unavailable'}
                    visit = {
                        'unique_id': appointment_id, 'patient_id': patient_id,
                        'patient_account': patient['username'], 'patient_name': patient['full_name'],
                        'doctor_id': doctor['id'], 'doctor_name': doctor['full_name'],
                        'department': doctor['specialty'], 'appointment_date': args['p_appointment_date'],
                        'start_time': args['p_start_time'], 'status': 'Waiting',
                        'consultation_mode': 'telemedicine', 'amount': amount,
                        'payment_status': 'Pending', 'payment_mode': 'Demo Wallet',
                        'payment_method': 'Medicare QR Demo Wallet', 'created_at': now,
                        'updated_at': now, 'diagnosis': [], 'advices': []
                    }
                    insert('appointments', visit, 'unique_id')
                intent_id = args['p_payment_intent_id']
                session_id = args['p_session_id']
                expires_at = args['p_expires_at']
                intent = {
                    'id': intent_id, 'patient_id': patient_id, 'doctor_id': doctor['id'],
                    'appointment_id': appointment_id,
                    'appointment_date': visit['appointment_date'], 'start_time': visit['start_time'],
                    'method': 'Demo bKash', 'provider_id': 'demo-wallet', 'mode': 'demo',
                    'amount': amount, 'status': 'Pending', 'presentation_demo': False,
                    'created_at': now, 'updated_at': now, 'expires_at': expires_at
                }
                qr_session = {
                    'id': session_id, 'appointment_id': appointment_id, 'patient_id': patient_id,
                    'payment_intent_id': intent_id, 'amount': amount,
                    'token_hash': args['p_token_hash'], 'payment_reference': args['p_payment_reference'],
                    'status': 'Pending', 'expires_at': expires_at, 'created_at': now,
                    'updated_at': now, 'completed_at': None, 'transaction_id': None
                }
                insert('payment_intents', intent)
                insert('payment_sessions', qr_session)
                if regenerate:
                    visit['payment_status'] = 'Pending'
                    visit['updated_at'] = now
                wallet = find('demo_wallets', user_id=patient_id)
                if not wallet:
                    wallet = {'id': 'wallet:' + patient_id, 'user_id': patient_id,
                              'virtual_balance': 5000, 'currency': 'BDT',
                              'created_at': now, 'updated_at': now}
                    insert('demo_wallets', wallet)
                return {'status': 'created', 'amount': amount, 'appointment_id': appointment_id,
                        'payment_intent_id': intent_id, 'session_id': session_id, 'expires_at': expires_at}

            if name == 'ensure_demo_wallet':
                user = find('users', id=args['p_user_id'], role='patient')
                if not user:
                    return {'status': 'invalid_user'}
                wallet = find('demo_wallets', user_id=user['id'])
                if not wallet:
                    wallet = {'id': args['p_wallet_id'], 'user_id': user['id'],
                              'virtual_balance': 5000, 'currency': 'BDT',
                              'created_at': now, 'updated_at': now}
                    insert('demo_wallets', wallet)
                return wallet

            if name == 'complete_demo_qr_payment':
                session = find('payment_sessions', id=args['p_session_id'])
                if not session or session['token_hash'] != args['p_token_hash']:
                    return {'status': 'not_found'}
                if session['patient_id'] != args['p_patient_id']:
                    return {'status': 'forbidden'}
                if session['status'] == 'Completed':
                    wallet = find('demo_wallets', user_id=session['patient_id'])
                    return {'status': 'Completed', 'transaction_id': session['transaction_id'],
                            'balance': wallet['virtual_balance']}
                expires = datetime.datetime.fromisoformat(session['expires_at'].replace('Z', '+00:00'))
                if session['status'] != 'Pending':
                    return {'status': session['status']}
                if expires <= datetime.datetime.now(datetime.timezone.utc):
                    session['status'] = 'Expired'
                    intent = find('payment_intents', id=session['payment_intent_id'])
                    visit = find('appointments', unique_id=session['appointment_id'])
                    intent['status'] = 'Expired'
                    visit['payment_status'] = 'Expired'
                    return {'status': 'Expired'}
                wallet = find('demo_wallets', user_id=session['patient_id'])
                intent = find('payment_intents', id=session['payment_intent_id'])
                visit = find('appointments', unique_id=session['appointment_id'])
                if wallet['virtual_balance'] < session['amount']:
                    session['status'] = intent['status'] = 'Failed'
                    visit['payment_status'] = 'Failed'
                    transaction = {
                        'id': args['p_failure_reference'], 'wallet_id': wallet['id'],
                        'payment_session_id': session['id'], 'appointment_id': visit['unique_id'],
                        'transaction_reference': args['p_failure_reference'], 'transaction_type': 'payment',
                        'amount': session['amount'], 'balance_before': wallet['virtual_balance'],
                        'balance_after': wallet['virtual_balance'], 'status': 'Failed', 'created_at': now
                    }
                    insert('demo_wallet_transactions', transaction)
                    return {'status': 'insufficient_balance', 'balance': wallet['virtual_balance']}
                before = wallet['virtual_balance']
                wallet['virtual_balance'] = before - session['amount']
                wallet['updated_at'] = now
                transaction_id = args['p_transaction_id']
                session.update({'status': 'Completed', 'completed_at': now, 'transaction_id': transaction_id, 'updated_at': now})
                intent.update({'status': 'Paid', 'transaction_id': transaction_id, 'paid_at': now, 'updated_at': now})
                visit.update({'status': 'Confirmed', 'payment_status': 'Paid', 'payment_mode': 'Demo Wallet',
                              'payment_method': 'Medicare QR Demo Wallet', 'transaction_id': transaction_id,
                              'paid_at': now, 'updated_at': now})
                insert('demo_wallet_transactions', {
                    'id': transaction_id, 'wallet_id': wallet['id'],
                    'payment_session_id': session['id'], 'appointment_id': visit['unique_id'],
                    'transaction_reference': transaction_id, 'transaction_type': 'payment',
                    'amount': session['amount'], 'balance_before': before,
                    'balance_after': wallet['virtual_balance'], 'status': 'Completed', 'created_at': now
                })
                return {'status': 'Completed', 'transaction_id': transaction_id, 'balance': wallet['virtual_balance']}

            if name in ('cancel_demo_qr_payment', 'expire_demo_qr_payment'):
                qr_session = find('payment_sessions', id=args['p_session_id'])
                if not qr_session or qr_session['patient_id'] != args['p_patient_id']:
                    return {'status': 'not_found'}
                if name == 'expire_demo_qr_payment' and qr_session['status'] == 'Pending':
                    expires = datetime.datetime.fromisoformat(qr_session['expires_at'].replace('Z', '+00:00'))
                    if expires > datetime.datetime.now(datetime.timezone.utc):
                        return {'status': 'Pending'}
                    new_status = 'Expired'
                else:
                    new_status = 'Cancelled' if qr_session['status'] == 'Pending' else qr_session['status']
                qr_session['status'] = new_status
                intent = find('payment_intents', id=qr_session['payment_intent_id'])
                visit = find('appointments', unique_id=qr_session['appointment_id'])
                intent['status'] = new_status
                if new_status == 'Cancelled':
                    visit['status'] = 'Cancelled'
                visit['payment_status'] = new_status
                return {'status': new_status}

            if name == 'ensure_qr_demo_consultation':
                visit = find('appointments', unique_id=args['p_appointment_id'])
                if not visit or visit['status'] != 'Confirmed' or visit['payment_status'] != 'Paid':
                    return {'status': 'not_ready'}
                existing = find('consultations', appointment_id=visit['unique_id'])
                if existing:
                    return {**existing, 'created': False}
                start = datetime.datetime.fromisoformat(
                    visit['appointment_date'] + 'T' + visit['start_time'][:5] + ':00+06:00'
                )
                consultation = {
                    'id': args['p_consultation_id'], 'appointment_id': visit['unique_id'],
                    'patient_id': visit['patient_id'], 'doctor_id': visit['doctor_id'],
                    'meeting_provider': 'jitsi', 'meeting_room_id': args['p_room_id'],
                    'meeting_url': args['p_meeting_url'], 'scheduled_at': start.astimezone(datetime.timezone.utc).isoformat(),
                    'scheduled_end_at': (start + datetime.timedelta(minutes=30)).astimezone(datetime.timezone.utc).isoformat(),
                    'duration_minutes': 30, 'consultation_status': 'Scheduled',
                    'created_at': now, 'updated_at': now
                }
                insert('consultations', consultation)
                insert('consultation_events', {
                    'id': 'event:' + consultation['id'] + ':scheduled', 'consultation_id': consultation['id'],
                    'appointment_id': visit['unique_id'], 'event_type': 'Scheduled',
                    'scheduled_at': consultation['scheduled_at'], 'created_at': now
                })
                return {**consultation, 'created': True}

            if name == 'reset_demo_wallet':
                wallet = find('demo_wallets', user_id=args['p_user_id'])
                if not wallet:
                    wallet = {'id': args['p_wallet_id'], 'user_id': args['p_user_id'],
                              'virtual_balance': 5000, 'currency': 'BDT', 'created_at': now, 'updated_at': now}
                    insert('demo_wallets', wallet)
                before = wallet['virtual_balance']
                wallet.update({'virtual_balance': args['p_new_balance'], 'updated_at': now})
                insert('demo_wallet_transactions', {
                    'id': args['p_transaction_reference'], 'wallet_id': wallet['id'],
                    'transaction_reference': args['p_transaction_reference'],
                    'transaction_type': 'admin_reset', 'amount': abs(args['p_new_balance'] - before),
                    'balance_before': before, 'balance_after': args['p_new_balance'],
                    'status': 'Completed', 'created_at': now
                })
                return wallet
        return {'status': 'unsupported'}

    def do_DELETE(self):
        parsed = urllib.parse.urlparse(self.path)
        table = parsed.path.rsplit('/', 1)[-1]
        filters = urllib.parse.parse_qs(parsed.query)
        with state_lock:
            rows = remote_rows.get(table, [])
            remote_rows[table] = [
                row for row in rows
                if not any(
                    re.fullmatch(r'eq\.(.*)', values[0])
                    and str(row.get(key)) == re.fullmatch(r'eq\.(.*)', values[0]).group(1)
                    for key, values in filters.items()
                )
            ]
        self.send_response(204)
        self.send_header('Content-Length', '0')
        self.end_headers()

    def log_message(self, _format, *_args):
        return


def available_port():
    with socket.socket() as sock:
        sock.bind(('127.0.0.1', 0))
        return sock.getsockname()[1]


mock = ThreadingHTTPServer(('127.0.0.1', 0), SupabaseMock)
mock_port = mock.server_address[1]
thread = threading.Thread(target=mock.serve_forever, daemon=True)
thread.start()
app_port = available_port()
base = f'http://127.0.0.1:{app_port}'
env = {
    **os.environ,
    'DATABASE_PROVIDER': 'supabase',
    'SUPABASE_URL': f'http://127.0.0.1:{mock_port}',
    'SUPABASE_SERVICE_ROLE_KEY': 'test-only-service-role-key',
    'BKASH_SANDBOX_ENABLED': 'false',
    'NODE_ENV': 'test',
    'APP_BASE_URL': f'http://127.0.0.1:{app_port}',
    'DEMO_PAYMENT_ENABLED': 'true',
    'HOST': '127.0.0.1',
    'PORT': str(app_port)
}
env.pop('DATA_FILE', None)


def start_server():
    process = subprocess.Popen(
        ['node', 'server.js'],
        cwd=root / 'backend',
        env=env,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE
    )
    for _ in range(100):
        if process.poll() is not None:
            output, error = process.communicate()
            raise RuntimeError(
                'Medicare failed to start against the mock Supabase REST API: '
                + error.decode(errors='replace')
                + output.decode(errors='replace')
            )
        try:
            if requests.get(base, timeout=0.3).ok:
                return process
        except requests.RequestException:
            time.sleep(0.1)
    process.terminate()
    process.wait(timeout=10)
    raise RuntimeError('Medicare did not start against the mock Supabase REST API')


def stop_server(process):
    process.terminate()
    process.wait(timeout=10)


def call(method, route, token=None, body=None, expected=200):
    headers = {'Authorization': 'Bearer ' + token} if token else {}
    response = requests.request(method, base + '/api' + route, headers=headers, json=body, timeout=10)
    assert response.status_code == expected, (route, response.status_code, response.text)
    return response.json()


process = None
try:
    process = start_server()
    session = call('POST', '/auth/login', body={
        'role': 'patient',
        'identifier': 'patient',
        'password': 'Demo123!'
    })
    token = session['token']
    record = call('POST', '/health/records', token, {'pulse_bpm': 74})
    date = (datetime.date.today() + datetime.timedelta(days=15)).isoformat()
    intent = call('POST', '/v7/payments', token, {
        'doctorId': 'DOC-003',
        'date': date,
        'startTime': '11:30',
        'method': 'Demo bKash'
    })
    challenge = call('POST', '/v7/payments/' + intent['id'] + '/demo-code', token, {})
    appointment = call('POST', '/v7/payments/' + intent['id'] + '/demo-verify', token, {
        'code': challenge['verificationCode']
    })
    assert appointment['paymentStatus'] == 'Paid' and appointment['status'] == 'Confirmed'
    assert any(row['id'] == record['id'] and row['patient_id'] == session['user']['id']
               for row in remote_rows['health_records'])
    assert any(row['id'] == intent['id'] and row['transaction_id'] == appointment['transactionId']
               for row in remote_rows['payment_intents'])

    stop_server(process)
    process = start_server()
    assert call('GET', '/profile', token=token)['username'] == 'patient'
    assert any(item['id'] == record['id'] for item in call('GET', '/health/records', token=token))
    assert any(item['id'] == intent['id'] and item['transactionId'] == appointment['transactionId']
               for item in call('GET', '/v7/payments', token=token))
    assert any(item['uniqueId'] == appointment['uniqueId']
               for item in call('GET', '/overview', token=token)['visits'])

    qr_date = (datetime.date.today() + datetime.timedelta(days=30)).isoformat()
    qr = call('POST', '/qr-payments', token, {
        'doctorId': 'DOC-004', 'date': qr_date, 'startTime': '15:30'
    })
    qr_token = urllib.parse.urlparse(qr['paymentURL']).query.split('token=', 1)[1]
    preview = call('GET', '/demo-pay/preview?token=' + qr_token, token=token)
    assert preview['balance'] == 5000 and preview['amount'] == 500
    result = call('POST', '/demo-pay/confirm', token, {
        'sessionId': qr['id'], 'token': qr_token
    })
    assert result['status'] == 'Completed' and result['balance'] == 4500
    assert any(row['id'] == qr['id'] and row['status'] == 'Completed'
               for row in remote_rows['payment_sessions'])
    assert any(row['appointment_id'] == qr['appointmentId'] and row['status'] == 'Completed'
               for row in remote_rows['demo_wallet_transactions'])
    assert any(row['appointment_id'] == qr['appointmentId']
               for row in remote_rows['consultations'])

    stop_server(process)
    process = start_server()
    assert call('GET', '/demo-wallet', token=token)['balance'] == 4500
    assert any(item['id'] == qr['id'] and item['status'] == 'Completed'
               for item in call('GET', '/qr-payments', token=token))
    print('PASS mocked Supabase account, Health Tracker, legacy payment, atomic QR wallet, appointment, consultation and persistence across restarts', flush=True)
finally:
    if process and process.poll() is None:
        stop_server(process)
    mock.shutdown()
    mock.server_close()
