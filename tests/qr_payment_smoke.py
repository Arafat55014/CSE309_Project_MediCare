import concurrent.futures
import datetime
import os
import pathlib
import socket
import subprocess
import tempfile
import time
import urllib.parse
import uuid

import requests

root = pathlib.Path(__file__).resolve().parents[1]


def available_port():
    with socket.socket() as sock:
        sock.bind(('127.0.0.1', 0))
        return sock.getsockname()[1]


with tempfile.TemporaryDirectory(prefix='medicare-qr-') as temp:
    port = available_port()
    base = f'http://127.0.0.1:{port}'
    env = {
        **os.environ,
        'NODE_ENV': 'test',
        'DATABASE_PROVIDER': 'local',
        'DATA_FILE': str(pathlib.Path(temp) / 'data.json'),
        'PORT': str(port),
        'HOST': '0.0.0.0',
        'MEDICARE_URL': base,
        'APP_BASE_URL': '',
        'DEMO_PAYMENT_ENABLED': 'true',
        'QR_SESSION_TTL_MS': '3000',
        'BKASH_SANDBOX_ENABLED': 'false',
        'PRESENTATION_DEMO_MODE': 'true',
        'PRESENTATION_DEMO_USERNAMES': 'patient,rahman',
        'JITSI_DOMAIN': 'meet.jit.si'
    }
    process = subprocess.Popen(
        ['node', 'server.js'],
        cwd=root / 'backend',
        env=env,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE
    )

    def call(method, route, token=None, body=None, expected=200):
        headers = {'Authorization': 'Bearer ' + token} if token else {}
        response = requests.request(method, base + '/api' + route, headers=headers, json=body, timeout=10)
        assert response.status_code == expected, (route, response.status_code, response.text)
        return response.json()

    def login(role, username):
        session = call('POST', '/auth/login', body={
            'role': role, 'identifier': username, 'password': 'Demo123!'
        })
        return session['token'], session['user']

    try:
        for _ in range(100):
            if process.poll() is not None:
                stdout, stderr = process.communicate()
                raise RuntimeError(stderr.decode(errors='replace') + stdout.decode(errors='replace'))
            try:
                if requests.get(base, timeout=0.25).ok:
                    break
            except requests.RequestException:
                time.sleep(0.1)
        else:
            raise RuntimeError('QR integration server did not start.')

        patient_token, patient = login('patient', 'patient')
        admin_token, _ = login('admin', 'admin')
        signup = call('POST', '/auth/signup', body={
            'fullName': 'Fictional Other Patient',
            'email': f'{uuid.uuid4().hex}@example.test',
            'password': 'Demo123!'
        })
        other_token = signup['token']
        wallet = call('GET', '/demo-wallet', patient_token)
        assert wallet['balance'] == 5000 and wallet['redeemable'] is False

        date = (datetime.date.today() + datetime.timedelta(days=12)).isoformat()
        first = call('POST', '/qr-payments', patient_token, {
            'doctorId': 'DOC-001', 'date': date, 'startTime': '10:30',
            'amount': 0.01, 'status': 'Completed'
        })
        assert first['amount'] == 500 and first['status'] == 'Pending'
        assert first['qrDataUrl'].startswith('data:image/png;base64,')
        payment_url = urllib.parse.urlparse(first['paymentURL'])
        assert payment_url.path == '/telemedicine/demo-pay.html'
        assert len(urllib.parse.parse_qs(payment_url.query).get('token', [''])[0]) >= 40
        lan_addresses = subprocess.check_output([
            'node', '-e',
            "const os=require('node:os'); for(const values of Object.values(os.networkInterfaces())) for(const value of values||[]) if(value.family==='IPv4'&&!value.internal) console.log(value.address)"
        ], text=True).splitlines()
        if lan_addresses:
            assert payment_url.hostname in lan_addresses and payment_url.hostname != 'localhost'
        else:
            assert payment_url.hostname in ('localhost', '127.0.0.1')
        payment_page = requests.get(first['paymentURL'], timeout=10)
        assert payment_page.ok and '/telemedicine/demo-pay.js' in payment_page.text
        assert first['paymentReference'].startswith('MEDQR-')
        assert first['doctorName'] == 'Dr. Sarah Ahmed'
        call('POST', '/demo-pay/confirm', patient_token, {
            'sessionId': first['id'], 'token': 'invalid-token'
        }, 404)

        second = call('POST', '/qr-payments', patient_token, {
            'doctorId': 'DOC-002', 'date': date, 'startTime': '11:00'
        })
        assert second['qrDataUrl'] != first['qrDataUrl']
        call('GET', '/demo-pay/preview?token=' + first['paymentURL'].split('token=', 1)[1], other_token, expected=404)

        time.sleep(3.1)
        expired = call('GET', '/qr-payments/' + first['id'], patient_token)
        assert expired['status'] == 'Expired'
        regenerated = call('POST', f"/qr-payments/{first['id']}/regenerate", patient_token, {})
        assert regenerated['id'] != first['id'] and regenerated['status'] == 'Pending'
        assert regenerated['qrDataUrl'] != first['qrDataUrl']

        token = regenerated['paymentURL'].split('token=', 1)[1]
        preview = call('GET', '/demo-pay/preview?token=' + token, patient_token)
        assert preview['merchant'] == 'Medicare Demo Wallet'
        assert preview['balance'] == 5000 and preview['balanceAfter'] == 4500
        assert not {'patientName', 'appointmentId', 'doctorName', 'health'} & preview.keys()
        call('GET', '/demo-pay/preview?token=' + token, other_token, expected=404)

        def confirm():
            return call('POST', '/demo-pay/confirm', patient_token, {
                'sessionId': regenerated['id'], 'token': token
            })

        with concurrent.futures.ThreadPoolExecutor(max_workers=2) as pool:
            first_result, duplicate_result = list(pool.map(lambda _index: confirm(), range(2)))
        assert first_result['transactionId'] == duplicate_result['transactionId']
        assert first_result['balance'] == duplicate_result['balance'] == 4500
        assert first_result['status'] == duplicate_result['status'] == 'Completed'
        assert call('GET', '/demo-wallet', patient_token)['balance'] == 4500

        status = call('GET', '/qr-payments/' + regenerated['id'], patient_token)
        assert status['status'] == 'Completed' and status['consultationReady']
        assert status['transactionId'] == first_result['transactionId']
        receipt = call('GET', '/qr-payments/' + regenerated['id'] + '/receipt', patient_token)
        assert receipt['paymentMethod'] == 'Medicare QR Demo Wallet'
        assert receipt['note'] == 'Academic simulation only. No real money was transferred.'
        appointment = next(
            visit for visit in call('GET', '/overview', patient_token)['visits']
            if visit['uniqueId'] == regenerated['appointmentId']
        )
        assert appointment['status'] == 'Confirmed' and appointment['paymentStatus'] == 'Paid'
        assert appointment['transactionId'] == receipt['transactionId']
        consultations = call('GET', '/consultations/upcoming', patient_token)
        assert sum(item['appointmentId'] == appointment['uniqueId'] for item in consultations) == 1
        print('PASS unique QR sessions, expiry/regeneration, scoped authorization, atomic wallet payment, replay/concurrency, receipt and Jitsi room', flush=True)

        call('POST', '/admin/demo-wallets/reset', admin_token, {
            'userId': patient['id'], 'balance': 0
        })
        insufficient = call('POST', '/qr-payments', patient_token, {
            'doctorId': 'DOC-003', 'date': date, 'startTime': '14:30'
        })
        insufficient_token = insufficient['paymentURL'].split('token=', 1)[1]
        call('POST', '/demo-pay/confirm', patient_token, {
            'sessionId': insufficient['id'], 'token': insufficient_token
        }, 402)
        failed = call('GET', '/qr-payments/' + insufficient['id'], patient_token)
        assert failed['status'] == 'Failed'
        assert call('GET', '/demo-wallet', patient_token)['balance'] == 0
        call('POST', '/admin/demo-wallets/reset', admin_token, {
            'userId': patient['id'], 'balance': 5000
        })
        recovered = call('POST', f"/qr-payments/{insufficient['id']}/regenerate", patient_token, {})
        recovered_token = recovered['paymentURL'].split('token=', 1)[1]
        paid = call('POST', '/demo-pay/confirm', patient_token, {
            'sessionId': recovered['id'], 'token': recovered_token
        })
        assert paid['status'] == 'Completed' and paid['balance'] == 4500
        print('PASS insufficient-balance failure, admin-only reset, and retry without charging twice', flush=True)

        cancelled = call('POST', '/qr-payments', patient_token, {
            'doctorId': 'DOC-004', 'date': date, 'startTime': '15:30'
        })
        call('POST', f"/qr-payments/{cancelled['id']}/cancel", patient_token, {})
        assert call('GET', '/qr-payments/' + cancelled['id'], patient_token)['status'] == 'Cancelled'
        assert call('POST', '/demo-pay/confirm', patient_token, {
            'sessionId': cancelled['id'],
            'token': cancelled['paymentURL'].split('token=', 1)[1]
        }, 409)
        print('PASS cancellation and rejection of cancelled payment confirmation', flush=True)
    finally:
        if process.poll() is None:
            process.terminate()
        process.wait(timeout=10)
