import requests,datetime,os
base=os.environ.get('MEDICARE_URL','http://127.0.0.1:8000')+'/api'
def login(role,user):
 r=requests.post(base+'/auth/login',json={'role':role,'identifier':user,'password':'Demo123!'});r.raise_for_status();return {'Authorization':'Bearer '+r.json()['token']}
def call(h,m,p,b=None,status=200):
 r=requests.request(m,base+p,headers=h,json=b);assert r.status_code==status,(p,r.status_code,r.text);return r.json()
p=login('patient','patient');d=login('doctor','rahman');day=(datetime.date.today()+datetime.timedelta(days=12)).isoformat();b={'doctorId':'DOC-002','date':day,'startTime':'11:30','method':'Demo Card'};call(p,'POST','/v7/payments',b,400)
for method in ['Demo bKash','Demo Nagad']:
 b['method']=method;b['amount']=1
 x=call(p,'POST','/v7/payments',b);assert x['amount']==800 and x['status']=='Pending';call(p,'POST','/v7/payments/'+x['id'],{'outcome':'failure'},402);assert any(y['id']==x['id'] and y['status']=='Failed' for y in call(p,'GET','/v7/payments'));assert next(s for s in call(p,'GET','/slots?doctorId=DOC-002&date='+day)['slots'] if s['time']=='11:30')['available']
 x=call(p,'POST','/v7/payments',b);call(p,'POST','/v7/payments/'+x['id'],{'outcome':'cancel'});assert any(y['id']==x['id'] and y['status']=='Cancelled' for y in call(p,'GET','/v7/payments'))
 x=call(p,'POST','/v7/payments',b);v=call(p,'POST','/v7/payments/'+x['id'],{'outcome':'success'});assert v['amount']==800 and v['paymentMethod']==method;assert call(p,'POST','/v7/payments/'+x['id'],{'outcome':'success'})['uniqueId']==v['uniqueId'];call(p,'POST','/v7/payments',b,409);assert any(y['uniqueId']==v['uniqueId'] for y in call(d,'GET','/overview')['visits']);call(p,'PATCH','/appointments/'+v['uniqueId'],{'action':'cancel'});assert any(y['id']==x['id'] and y['status']=='Refunded' for y in call(p,'GET','/v7/payments'));print('PASS',method,'fee, failure, cancel, success, replay, slot, refund')
