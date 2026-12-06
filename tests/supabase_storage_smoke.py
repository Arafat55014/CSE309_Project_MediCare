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
        table = parsed.path.rsplit('/', 1)[-1]
        query = urllib.parse.parse_qs(parsed.query)
        conflict = query.get('on_conflict', ['id'])[0]
        key = conflict.split(',')[0]
        size = int(self.headers['Content-Length'])
        incoming = json.loads(self.rfile.read(size))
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
    print('PASS Supabase-backed account/session, health record, payment, and appointment survive restart', flush=True)
finally:
    if process and process.poll() is None:
        stop_server(process)
    mock.shutdown()
    mock.server_close()
