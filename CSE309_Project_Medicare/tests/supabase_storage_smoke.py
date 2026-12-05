import datetime
import json
import os
import pathlib
import socket
import subprocess
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import requests

root = pathlib.Path(__file__).resolve().parents[1]
state_lock = threading.Lock()
remote_state = {'payload': None}


class SupabaseMock(BaseHTTPRequestHandler):
    def do_GET(self):
        if not self.path.startswith('/rest/v1/medicare_state?'):
            self.send_error(404)
            return
        with state_lock:
            payload = remote_state['payload']
        body = json.dumps([] if payload is None else [{'payload': payload}]).encode()
        self.send_response(200)
        self.send_header('Content-Type', 'application/json')
        self.send_header('Content-Length', str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_POST(self):
        if not self.path.startswith('/rest/v1/medicare_state?on_conflict=id'):
            self.send_error(404)
            return
        size = int(self.headers['Content-Length'])
        row = json.loads(self.rfile.read(size))
        with state_lock:
            remote_state['payload'] = row['payload']
        self.send_response(201)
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
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL
    )
    for _ in range(100):
        if process.poll() is not None:
            raise RuntimeError('Medicare failed to start against the mock Supabase REST API')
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
    appointment = call('POST', '/v7/payments/' + intent['id'], token, {'outcome': 'success'})
    assert appointment['paymentStatus'] == 'Paid' and appointment['status'] == 'Confirmed'
    assert remote_state['payload']['health'][session['user']['id']][0]['id'] == record['id']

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
