import os,sys,tempfile,subprocess,time,socket,pathlib
import requests
root=pathlib.Path(__file__).resolve().parents[1]
subprocess.run(['node','--test',str(root/'tests'/'validation.test.js')],cwd=root,check=True)
subprocess.run([sys.executable,str(root/'tests'/'vercel_smoke.py')],cwd=root,check=True)
subprocess.run([sys.executable,str(root/'tests'/'auth_persistence_smoke.py')],cwd=root,check=True)
with tempfile.TemporaryDirectory(prefix='medicare-v8-') as temp:
 with socket.socket() as sock:
  sock.bind(('127.0.0.1',0));port=sock.getsockname()[1]
 env={**os.environ,'NODE_ENV':'test','DATABASE_PROVIDER':'local','BKASH_SANDBOX_ENABLED':'false','DEMO_PAYMENT_ENABLED':'true','APP_BASE_URL':f'http://127.0.0.1:{port}','HOST':'127.0.0.1','PRESENTATION_DEMO_MODE':'true','PRESENTATION_DEMO_USERNAMES':'patient,rahman','JITSI_DOMAIN':'meet.jit.si','CONSULTATION_EARLY_JOIN_MINUTES':'10','DATA_FILE':str(pathlib.Path(temp)/'data.json'),'PORT':str(port),'MEDICARE_URL':f'http://127.0.0.1:{port}'}
 proc=subprocess.Popen(['node','server.js'],cwd=root/'backend',env=env)
 try:
  for i in range(80):
   try:
    if requests.get(env['MEDICARE_URL'],timeout=.5).ok:break
   except requests.RequestException:time.sleep(.1)
  else:raise RuntimeError('Server did not start')
  scripts=['api_smoke.py','v5_smoke.py','v6_smoke.py','v7_smoke.py','consultation_smoke.py','v8_regression.py','qr_payment_smoke.py'] if '--browser' not in sys.argv else ['browser_smoke.py','payment_browser.py','consultation_browser.py']
  for s in scripts:subprocess.run([sys.executable,str(root/'tests'/s)],env=env,check=True)
  subprocess.run([sys.executable,str(root/'tests'/'supabase_storage_smoke.py')],env=env,check=True)
 finally:proc.terminate();proc.wait(timeout=10)
