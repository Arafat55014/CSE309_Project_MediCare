import hashlib
import os
import pathlib
import socket
import subprocess
import tempfile
import time

import requests


root = pathlib.Path(__file__).resolve().parents[1]


def free_port():
    with socket.socket() as sock:
        sock.bind(('127.0.0.1', 0))
        return sock.getsockname()[1]


ports = set()
while len(ports) < 3:
    ports.add(free_port())
worker_one_port, worker_two_port, control_port = ports

worker_source = r"""
const http = require('node:http');
const rows = new Map();
const now = () => new Date().toISOString();
const getRows = table => {
    if (!rows.has(table)) rows.set(table, []);
    return rows.get(table);
};
const response = (body, status = 200) =>
    new Response(body == null ? null : JSON.stringify(body), {
        status,
        headers: { 'Content-Type': 'application/json' }
    });

global.fetch = async (input, options = {}) => {
    const url = new URL(input);
    if (!url.pathname.startsWith('/rest/v1/')) return response({ message: 'Not found' }, 404);
    const isRpc = url.pathname.includes('/rpc/');
    const table = url.pathname.split('/').pop();
    const query = url.searchParams;
    if (isRpc) {
        const args = JSON.parse(options.body || '{}');
        if (table !== 'register_patient_account') return response({ message: 'Unknown RPC' }, 404);
        const userRows = getRows('users');
        if (userRows.some(user => user.username === args.p_username || user.email === args.p_email ||
            (args.p_phone && user.phone === args.p_phone))) {
            return response({ code: '23505', message: 'duplicate account' }, 409);
        }
        const user = {
            id: args.p_user_id, username: args.p_username, role: 'patient',
            full_name: args.p_full_name, password_hash: args.p_password_hash,
            email: args.p_email, phone: args.p_phone, created_at: now(), updated_at: now()
        };
        getRows('users').push(user);
        getRows('patients').push({
            user_id: args.p_user_id, mrn: args.p_mrn, age: args.p_age,
            gender: args.p_gender, blood_group: args.p_blood_group,
            allergies: args.p_allergies, created_at: now(), updated_at: now()
        });
        getRows('sessions').push({
            token: args.p_session_token, user_id: args.p_user_id,
            expires_at: args.p_session_expires_at, created_at: now()
        });
        return response({
            user_id: args.p_user_id, patient_user_id: args.p_user_id, session_created: true
        });
    }

    if (options.method === 'GET') {
        let result = [...getRows(table)];
        for (const [column, filter] of query.entries()) {
            if (['select', 'limit', 'offset'].includes(column)) continue;
            const separator = filter.indexOf('.');
            const operation = filter.slice(0, separator);
            const value = filter.slice(separator + 1);
            result = result.filter(row => {
                if (operation === 'eq') return String(row[column]) === value;
                if (operation === 'neq') return String(row[column]) !== value;
                if (operation === 'gt') return Date.parse(row[column]) > Date.parse(value);
                return true;
            });
        }
        const offset = Number(query.get('offset') || 0);
        const limit = Number(query.get('limit') || 1000);
        return response(result.slice(offset, offset + limit));
    }

    if (options.method === 'POST') {
        const incoming = JSON.parse(options.body || '[]');
        const conflict = query.get('on_conflict') || 'id';
        const target = getRows(table);
        for (const item of incoming) {
            const existing = target.find(row => row[conflict] === item[conflict]);
            if (existing) Object.assign(existing, item);
            else target.push(item);
        }
        return response(null, 204);
    }

    if (options.method === 'DELETE') {
        let remaining = getRows(table);
        for (const [column, filter] of query.entries()) {
            const separator = filter.indexOf('.');
            const operation = filter.slice(0, separator);
            const value = filter.slice(separator + 1);
            if (operation === 'eq') remaining = remaining.filter(row => String(row[column]) !== value);
            if (operation === 'neq') remaining = remaining.filter(row => String(row[column]) === value);
        }
        rows.set(table, remaining);
        return response(null, 204);
    }
    return response(null, 204);
};

const startWorker = (modulePath, port) => http.createServer(require(modulePath)).listen(port, '127.0.0.1');
const firstWorker = startWorker('./api/index.js', Number(process.env.WORKER_ONE_PORT));
const backendPath = require.resolve('./backend/server.js');
delete require.cache[backendPath];
delete require.cache[require.resolve('./api/index.js')];
const secondWorker = startWorker('./api/index.js', Number(process.env.WORKER_TWO_PORT));

http.createServer(async (req, res) => {
    if (req.url === '/expire' && req.method === 'POST') {
        let raw = '';
        for await (const chunk of req) raw += chunk;
        const { token, userId } = JSON.parse(raw);
        getRows('sessions').push({
            token, user_id: userId, expires_at: new Date(Date.now() - 1000).toISOString()
        });
        res.writeHead(204);
        return res.end();
    }
    res.writeHead(404);
    res.end();
}).listen(Number(process.env.CONTROL_PORT), '127.0.0.1');

process.on('SIGTERM', () => {
    firstWorker.close();
    secondWorker.close();
    process.exit(0);
});
"""

with tempfile.TemporaryDirectory(prefix='medicare-auth-vercel-') as temp:
    env = {
        **os.environ,
        'NODE_ENV': 'production',
        'VERCEL': '1',
        'DATABASE_PROVIDER': 'supabase',
        'SUPABASE_URL': 'http://127.0.0.1:54321',
        'SUPABASE_SERVICE_ROLE_KEY': 'test-only-auth-key',
        'DATA_FILE': '',
        'APP_BASE_URL': 'https://medicare-preview.example.vercel.app',
        'DEMO_PAYMENT_ENABLED': 'false',
        'PRESENTATION_DEMO_MODE': 'false',
        'WORKER_ONE_PORT': str(worker_one_port),
        'WORKER_TWO_PORT': str(worker_two_port),
        'CONTROL_PORT': str(control_port)
    }
    process = subprocess.Popen(
        ['node', '-e', worker_source],
        cwd=root,
        env=env,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE
    )

    def call(port, method, path, body=None, token=None, expected=200):
        headers = {}
        if token:
            headers['Authorization'] = 'Bearer ' + token
        response = requests.request(
            method,
            f'http://127.0.0.1:{port}/api?__api_path={path}',
            json=body,
            headers=headers,
            timeout=10
        )
        assert response.status_code == expected, response.text
        return response.json() if response.content else None

    try:
        first = {
            'role': 'patient', 'identifier': 'patient', 'password': 'Demo123!'
        }
        for _ in range(100):
            if process.poll() is not None:
                stdout, stderr = process.communicate()
                raise RuntimeError(stdout.decode(errors='replace') + stderr.decode(errors='replace'))
            try:
                call(worker_one_port, 'POST', 'auth/login', first)
                break
            except requests.RequestException:
                time.sleep(0.1)
        else:
            raise RuntimeError('First Vercel-style worker did not become ready.')

        call(worker_two_port, 'POST', 'auth/login', first)
        email = f'{os.urandom(8).hex()}@Example.Test'
        signup = call(worker_one_port, 'POST', 'auth/signup', {
            'fullName': 'Fictional Vercel Patient',
            'email': f'  {email}  ',
            'phone': '01912345678',
            'password': 'FictionalPass123!'
        })
        assert signup['user']['username'] == email.strip().lower()
        assert signup['user']['role'] == 'patient'
        assert signup['user']['patientId'] == signup['user']['id']
        assert signup['user']['mrn'].startswith('MRN-')

        verified = call(worker_two_port, 'GET', 'auth/me', token=signup['token'])
        assert verified['id'] == signup['user']['id']
        assert verified['mrn'] == signup['user']['mrn']
        assert verified['phone'] == '01912345678'

        call(worker_two_port, 'POST', 'auth/signup', {
            'fullName': 'Duplicate Patient',
            'email': email.strip().lower(),
            'phone': '01912345678',
            'password': 'FictionalPass123!'
        }, expected=409)

        new_login = call(worker_two_port, 'POST', 'auth/login', {
            'role': 'patient',
            'identifier': email.strip().lower(),
            'password': 'FictionalPass123!'
        })
        assert call(worker_one_port, 'GET', 'auth/me', token=new_login['token'])['id'] == signup['user']['id']
        portal = call(worker_two_port, 'GET', f"patients/{signup['user']['id']}/portal", token=new_login['token'])
        assert portal['profile']['mrn'] == signup['user']['mrn']

        for role, identifier in [
            ('doctor', 'sarah'), ('receptionist', 'receptionist'), ('admin', 'admin')
        ]:
            role_session = call(worker_one_port, 'POST', 'auth/login', {
                'role': role, 'identifier': identifier, 'password': 'Demo123!'
            })
            assert call(worker_two_port, 'GET', 'auth/me', token=role_session['token'])['role'] == role
        call(worker_one_port, 'GET', f"patients/{signup['user']['id']}/portal",
             token=role_session['token'], expected=403)

        call(worker_one_port, 'POST', 'auth/login', {
            'role': 'patient', 'identifier': email.strip().lower(),
            'password': 'incorrect-password'
        }, expected=401)

        expired_token = 'e' * 64
        expired_hash = hashlib.sha256(expired_token.encode()).hexdigest()
        requests.post(
            f'http://127.0.0.1:{control_port}/expire',
            json={'token': expired_hash, 'userId': signup['user']['id']},
            timeout=5
        ).raise_for_status()
        call(worker_two_port, 'GET', 'auth/me', token=expired_token, expected=401)

        call(worker_one_port, 'POST', 'auth/logout', token=new_login['token'])
        call(worker_two_port, 'GET', 'auth/me', token=new_login['token'], expected=401)
        assert call(worker_two_port, 'GET', 'auth/me', token=signup['token'])['id'] == signup['user']['id']
    finally:
        process.terminate()
        stdout, stderr = process.communicate(timeout=10)
        logs = stdout.decode(errors='replace') + stderr.decode(errors='replace')
        assert 'test-only-auth-key' not in logs

print('PASS Supabase-backed registration, patient profile and automatic session creation')
print('PASS live user lookup and bearer-session validation across two independent Vercel-style workers')
print('PASS refresh-style validation, email login, role checks, invalid credentials, expiry and logout revocation')
