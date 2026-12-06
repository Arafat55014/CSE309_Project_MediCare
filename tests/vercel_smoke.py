import datetime
import http.server
import json
import os
import pathlib
import socket
import subprocess
import tempfile
import threading
import time

import requests

root = pathlib.Path(__file__).resolve().parents[1]
config = json.loads((root / 'vercel.json').read_text())
assert config['outputDirectory'] == 'frontend'
assert config['rewrites'] == [{
    'source': '/api/:path*',
    'destination': '/api?__api_path=:path*'
}]
assert (root / 'api' / 'index.js').is_file()
assert json.loads((root / 'package.json').read_text())['dependencies']['qrcode']
assert 'getApiBase() { return \'/api\'; }' in (root / 'frontend' / 'js' / 'api.js').read_text()
assert 'apiFetch("/auth/login"' in (root / 'frontend' / 'login.html').read_text()
assert "apiFetch('/auth/me')" in (root / 'frontend' / 'portal.html').read_text()


class StaticHandler(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(root / 'frontend'), **kwargs)

    def log_message(self, *_args):
        pass


static_server = http.server.ThreadingHTTPServer(('127.0.0.1', 0), StaticHandler)
static_port = static_server.server_address[1]
threading.Thread(target=static_server.serve_forever, daemon=True).start()
static_base = f'http://127.0.0.1:{static_port}'
assert 'Healthcare made' in requests.get(static_base + '/', timeout=5).text
assert 'loginButton' in requests.get(static_base + '/login.html', timeout=5).text
assert requests.get(static_base + '/css/medicare.css', timeout=5).ok
assert requests.get(static_base + '/js/api.js', timeout=5).ok
assert requests.get(static_base + '/telemedicine/demo-pay.html', timeout=5).ok
static_server.shutdown()

with socket.socket() as sock:
    sock.bind(('127.0.0.1', 0))
    api_port = sock.getsockname()[1]

with tempfile.TemporaryDirectory(prefix='medicare-vercel-') as temp:
    env = {
        **os.environ,
        'NODE_ENV': 'test',
        'VERCEL': '1',
        'VERCEL_URL': 'medicare-preview.example.vercel.app',
        'DATABASE_PROVIDER': 'local',
        'DATA_FILE': str(pathlib.Path(temp) / 'data.json'),
        'PORT': str(api_port),
        'HOST': '127.0.0.1',
        'APP_BASE_URL': '',
        'DEMO_PAYMENT_ENABLED': 'true',
        'PRESENTATION_DEMO_MODE': 'false'
    }
    entrypoint = "const http=require('node:http');const handler=require('./api/index.js');http.createServer(handler).listen(Number(process.env.PORT),'127.0.0.1');"
    process = subprocess.Popen(
        ['node', '-e', entrypoint],
        cwd=root,
        env=env,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE
    )
    api_base = f'http://127.0.0.1:{api_port}'
    try:
        for _ in range(100):
            if process.poll() is not None:
                stdout, stderr = process.communicate()
                raise RuntimeError(stderr.decode(errors='replace') + stdout.decode(errors='replace'))
            try:
                requests.get(api_base, timeout=0.2)
                break
            except requests.RequestException:
                time.sleep(0.1)
        else:
            raise RuntimeError('Vercel API function adapter did not start.')

        login = requests.post(api_base + '/api?__api_path=auth/login', json={
            'role': 'patient', 'identifier': 'patient', 'password': 'Demo123!'
        }, timeout=10)
        assert login.ok, login.text
        token = login.json()['token']
        headers = {'Authorization': 'Bearer ' + token}
        doctors = requests.get(api_base + '/api?__api_path=doctors', headers=headers, timeout=10)
        assert doctors.ok and doctors.json()['doctors'], doctors.text
        health = requests.get(api_base + '/api?__api_path=healthz', timeout=10)
        assert health.ok and health.json()['status'] == 'ok', health.text
        assert health.json()['database']['connectivity'] == 'local'
        assert 'users' not in health.json() and 'patients' not in health.json()

        date = (datetime.date.today() + datetime.timedelta(days=8)).isoformat()
        checkout = requests.post(api_base + '/api/qr-payments', headers=headers, json={
            'doctorId': 'DOC-001', 'date': date, 'startTime': '10:30'
        }, timeout=10)
        assert checkout.ok, checkout.text
        assert checkout.json()['paymentURL'].startswith(
            'https://medicare-preview.example.vercel.app/telemedicine/demo-pay.html?token='
        )
    finally:
        process.terminate()
        process.wait(timeout=10)

with socket.socket() as sock:
    sock.bind(('127.0.0.1', 0))
    health_port = sock.getsockname()[1]

failed_start_env = {
    **os.environ,
    'NODE_ENV': 'production',
    'VERCEL': '1',
    'DATABASE_PROVIDER': '',
    'DATA_FILE': str(pathlib.Path(tempfile.gettempdir()) / 'medicare-vercel-health.json'),
    'SUPABASE_URL': '',
    'SUPABASE_SERVICE_ROLE_KEY': 'test-only-health-secret',
    'PORT': str(health_port)
}
entrypoint = "const http=require('node:http');const handler=require('./api/index.js');http.createServer(handler).listen(Number(process.env.PORT),'127.0.0.1');"
failed_process = subprocess.Popen(
    ['node', '-e', entrypoint],
    cwd=root,
    env=failed_start_env,
    stdout=subprocess.PIPE,
    stderr=subprocess.PIPE
)
health_base = f'http://127.0.0.1:{health_port}'
try:
    for _ in range(100):
        if failed_process.poll() is not None:
            stdout, stderr = failed_process.communicate()
            raise RuntimeError(stderr.decode(errors='replace') + stdout.decode(errors='replace'))
        try:
            failed_health = requests.get(
                health_base + '/api?__api_path=healthz', timeout=0.5
            )
            break
        except requests.RequestException:
            time.sleep(0.1)
    else:
        raise RuntimeError('Vercel health endpoint did not start after a database configuration failure.')
    failed_request = requests.get(
        health_base + '/api?__api_path=doctors', timeout=5
    )
    assert failed_request.status_code == 503, failed_request.text
    failed_health = requests.get(
        health_base + '/api?__api_path=healthz', timeout=5
    )
    assert failed_health.status_code == 503, failed_health.text
    assert failed_health.json()['initialization']['status'] == 'failed'
    assert failed_health.json()['initialization']['diagnostic']['reason'] == 'vercel_requires_supabase'
    assert 'test-only-health-secret' not in failed_health.text
finally:
    failed_process.terminate()
    _, failure_logs = failed_process.communicate(timeout=10)
    assert 'medicare_database_startup_failed' in failure_logs.decode(errors='replace')
    assert 'test-only-health-secret' not in failure_logs.decode(errors='replace')

with socket.socket() as sock:
    sock.bind(('127.0.0.1', 0))
    recovery_port = sock.getsockname()[1]

recovery_env = {
    **os.environ,
    'NODE_ENV': 'production',
    'VERCEL': '1',
    'DATABASE_PROVIDER': 'supabase',
    'SUPABASE_URL': 'http://127.0.0.1:54321',
    'SUPABASE_SERVICE_ROLE_KEY': 'test-only-recovery-secret',
    'DATA_FILE': '',
    'APP_BASE_URL': 'https://medicare-preview.example.vercel.app',
    'DEMO_PAYMENT_ENABLED': 'true',
    'PRESENTATION_DEMO_MODE': 'false',
    'PORT': str(recovery_port)
}
recovery_entrypoint = """
let userReadCount = 0;
const remoteRows = new Map();
const tableRows = table => {
    if (!remoteRows.has(table)) remoteRows.set(table, []);
    return remoteRows.get(table);
};
global.fetch = async (url, options) => {
    const parsed = new URL(url);
    const table = parsed.pathname.split('/').pop();
    const query = parsed.searchParams;
    if (table === 'users' && options.method === 'GET') {
        userReadCount += 1;
        if (userReadCount <= 2) {
            const error = new Error('simulated transient timeout');
            error.name = 'TimeoutError';
            throw error;
        }
    }
    if (options.method === 'GET') {
        let result = [...tableRows(table)];
        for (const [column, filter] of query.entries()) {
            if (['select', 'limit', 'offset'].includes(column)) continue;
            const separator = filter.indexOf('.');
            const operator = filter.slice(0, separator);
            const value = filter.slice(separator + 1);
            result = result.filter(row => {
                if (operator === 'eq') return String(row[column]) === value;
                if (operator === 'gt') return Date.parse(row[column]) > Date.parse(value);
                return true;
            });
        }
        const offset = Number(query.get('offset') || 0);
        const limit = Number(query.get('limit') || 1000);
        return new Response(JSON.stringify(result.slice(offset, offset + limit)), {
            status: 200, headers: { 'Content-Type': 'application/json' }
        });
    }
    if (options.method === 'POST') {
        const target = tableRows(table);
        const conflict = query.get('on_conflict') || 'id';
        for (const item of JSON.parse(options.body || '[]')) {
            const existing = target.find(row => row[conflict] === item[conflict]);
            if (existing) Object.assign(existing, item);
            else target.push(item);
        }
    }
    return new Response(null, { status: 204 });
};
const http = require('node:http');
const handler = require('./api/index.js');
http.createServer(handler).listen(Number(process.env.PORT), '127.0.0.1');
"""
recovery_process = subprocess.Popen(
    ['node', '-e', recovery_entrypoint],
    cwd=root,
    env=recovery_env,
    stdout=subprocess.PIPE,
    stderr=subprocess.PIPE
)
recovery_base = f'http://127.0.0.1:{recovery_port}'
try:
    for _ in range(100):
        if recovery_process.poll() is not None:
            stdout, stderr = recovery_process.communicate()
            raise RuntimeError(stderr.decode(errors='replace') + stdout.decode(errors='replace'))
        try:
            requests.get(recovery_base, timeout=1)
            break
        except requests.RequestException:
            time.sleep(0.1)
    else:
        raise RuntimeError('Vercel recovery test server did not start.')

    time.sleep(0.3)
    failed_start = requests.get(
        recovery_base + '/api?__api_path=healthz', timeout=5
    )
    assert failed_start.status_code == 503, failed_start.text
    failed_status = failed_start.json()
    assert failed_status['initialization']['status'] == 'failed', failed_status
    assert failed_status['initialization']['diagnostic']['table'] == 'users', failed_status
    assert failed_status['initialization']['diagnostic']['retryable'] is True, failed_status
    assert failed_status['database']['connectivity'] == 'connected', failed_status

    time.sleep(failed_status['initialization']['retryInMs'] / 1000 + 0.05)
    recovered_login = requests.post(
        recovery_base + '/api?__api_path=auth/login',
        json={'role': 'patient', 'identifier': 'patient', 'password': 'Demo123!'},
        timeout=10
    )
    assert recovered_login.ok and recovered_login.json().get('token'), recovered_login.text
finally:
    recovery_process.terminate()
    recovery_stdout, recovery_stderr = recovery_process.communicate(timeout=10)
    logs = recovery_stdout.decode(errors='replace') + recovery_stderr.decode(errors='replace')
    assert 'medicare_supabase_read_retry' in logs
    assert 'medicare_database_startup_failed' in logs
    assert 'medicare_database_startup_ready' in logs, logs
    assert 'test-only-recovery-secret' not in logs

print('PASS Vercel static output: homepage, login, CSS, JS and mobile payment page')
print('PASS Vercel /api/* rewrite: POST login, authenticated API routes and HTTPS QR base URL')
print('PASS /api/healthz: readiness, Supabase connectivity and sanitized startup failure diagnostics')
print('PASS Vercel transient Supabase timeout retry and initialization recovery')
