import requests,datetime,os
base=os.environ.get('MEDICARE_URL','http://127.0.0.1:8000')+'/api'
def login(role,user):
 r=requests.post(base+'/auth/login',json={'role':role,'identifier':user,'password':'Demo123!'});r.raise_for_status();return {'Authorization':'Bearer '+r.json()['token']}
def call(h,m,p,b=None,status=200):
 r=requests.request(m,base+p,headers=h,json=b);assert r.status_code==status,(p,r.status_code,r.text);return r.json()
p=login('patient','patient');d=login('doctor','rahman');r=login('receptionist','receptionist');day=(datetime.date.today()+datetime.timedelta(days=12)).isoformat();b={'doctorId':'DOC-002','date':day,'startTime':'11:30','method':'Demo Card'};call(p,'POST','/v7/payments',b,400)
options=call(p,'GET','/v7/payment-options');assert options['mode']=='demo' and {x['id'] for x in options['methods']}=={'Demo bKash','Demo Nagad'};assert not any('card' in x['id'].lower() or 'bank' in x['id'].lower() for x in options['methods'])
call(r,'PATCH','/v4/visit/DEMO-DOC-002-0',{'action':'payment','amount':800,'paid':True},409);call(d,'PATCH','/appointments/DEMO-DOC-002-0',{'action':'confirm'},409);print('PASS payment methods, manual telemedicine billing, and unverified confirmation blocked')
invalid_date={'doctorId':'DOC-002','date':f'{datetime.date.today().year+1:04d}-02-31','startTime':'11:30','method':'Demo bKash'};call(p,'POST','/v7/payments',invalid_date,409);assert not any(x['date']==invalid_date['date'] for x in call(p,'GET','/v7/payments'));print('PASS invalid calendar date rejected without creating payment intent')
for method in ['Demo bKash','Demo Nagad']:
 b['method']=method;b['amount']=1
 x=call(p,'POST','/v7/payments',b);retry=call(p,'POST','/v7/payments',b);assert retry['id']==x['id'] and x['amount']==800 and x['status']=='Pending';assert not next(s for s in call(p,'GET','/slots?doctorId=DOC-002&date='+day)['slots'] if s['time']=='11:30')['available'];call(p,'POST','/v7/payments/'+x['id'],{'outcome':'failure'},402);assert any(y['id']==x['id'] and y['status']=='Failed' for y in call(p,'GET','/v7/payments'));assert next(s for s in call(p,'GET','/slots?doctorId=DOC-002&date='+day)['slots'] if s['time']=='11:30')['available']
 x=call(p,'POST','/v7/payments',b);call(p,'POST','/v7/payments/'+x['id'],{'outcome':'cancel'});assert any(y['id']==x['id'] and y['status']=='Cancelled' for y in call(p,'GET','/v7/payments'))
 x=call(p,'POST','/v7/payments',b)
 if method=='Demo bKash':
  call(p,'POST','/v7/payments/'+x['id'],{'outcome':'success'},409)
  challenge=call(p,'POST','/v7/payments/'+x['id']+'/demo-code',{})
  call(p,'POST','/v7/payments/'+x['id']+'/demo-verify',{'code':'000000' if challenge['verificationCode']!='000000' else '000001'},400)
  v=call(p,'POST','/v7/payments/'+x['id']+'/demo-verify',{'code':challenge['verificationCode']})
 else:v=call(p,'POST','/v7/payments/'+x['id'],{'outcome':'success'})
 assert v['amount']==800 and v['paymentMethod']==method and v['status']=='Confirmed';assert call(p,'POST','/v7/payments/'+x['id'],{'outcome':'success'})['uniqueId']==v['uniqueId'];receipt=call(p,'GET','/v7/payments/'+x['id']+'/receipt');assert receipt['transactionId']==v['transactionId'] and receipt['status']=='Paid'
 if method=='Demo bKash':assert receipt['verificationLabel']=='Simulated demo payment; not verified by bKash'
 call(p,'POST','/v7/payments',b,409);assert any(y['uniqueId']==v['uniqueId'] for y in call(d,'GET','/overview')['visits']);call(p,'PATCH','/appointments/'+v['uniqueId'],{'action':'cancel'});assert any(y['id']==x['id'] and y['status']=='Refunded' for y in call(p,'GET','/v7/payments'));print('PASS',method,'fee, failure, cancel, verification, replay, slot, receipt, refund')
