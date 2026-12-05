import requests,os,datetime,uuid
base=os.environ['MEDICARE_URL']+'/api'
def call(m,p,b=None,h=None,status=200):
 r=requests.request(m,base+p,json=b,headers=h);assert r.status_code==status,(p,r.status_code,r.text);return r.json()
def login(role,user):return {'Authorization':'Bearer '+call('POST','/auth/login',{'role':role,'identifier':user,'password':'Demo123!'})['token']}
p=login('patient','patient');d=login('doctor','sarah');a=login('admin','admin');r=login('receptionist','receptionist')
day=(datetime.date.today()+datetime.timedelta(days=20)).isoformat();v=call('POST','/appointments',{'doctorId':'DOC-001','date':day,'startTime':'10:00','prescribedMedicines':[{'name':'Fake'}],'diagnosis':['Fake'],'prescribedBy':'Fake'},p)['tokenCode'];record=next(x for x in call('GET','/overview',h=p)['visits'] if x['uniqueId']==v);assert not any(k in record for k in ['prescribedMedicines','diagnosis','prescribedBy']);print('PASS appointment whitelist')
call('PUT','/clinic/visits',[{'uniqueId':v,'diagnosis':['Asthma & COPD'],'prescribedMedicines':[],'prescriptionState':'Final'}],d)
for _ in range(3):
 x=next(x for x in call('GET','/clinic/visits',h=d) if x['uniqueId']==v);assert x['diagnosis']==['Asthma & COPD'];call('PUT','/clinic/visits',[x],d)
print('PASS raw text roundtrip')
call('POST','/auth/signup',{'fullName':'Demo','email':uuid.uuid4().hex+'@example.test','phone':'+8801700000000','password':'Demo123!'},status=409)
res=requests.post(base+'/auth/login',data='null',headers={'Content-Type':'application/json'});assert res.status_code==400
for _ in range(10):call('POST','/auth/login',{'identifier':'unknown','password':'bad'},status=401)
call('POST','/auth/login',{'identifier':'unknown','password':'bad'},status=429)
call('PUT','/reminders',[{'junk':1}],p,400);reminder={'id':'reminder-demo','name':'Fictional medicine','type':'Tablet','strength':'Demo only','dosage':'As prescribed','time':'09:30','startDate':day,'endDate':day,'instruction':'','mealInstruction':'After meal','notes':'','stock':5,'takenDates':[]};call('PUT','/reminders',[reminder],p);assert call('GET','/reminders',h=p)[0]['stock']==5;call('PUT','/reminders',[{**reminder,'stock':-1}],p,400);call('POST','/health/records',{'pulse_bpm':72,'measured_at':'2090-01-01T00:00:00Z'},p,400);print('PASS duplicate phone, null body, throttling, validated reminder fields, future date')
call('PATCH','/profile',{'age':25,'gender':'Not specified','bloodGroup':'Not recorded','allergies':'Not recorded'},p);assert call('GET','/v8/patient?visit='+v,h=d)['age']==25
call('PATCH','/appointments/'+v,{'action':'confirm'},r);assert call('GET','/v8/notices',h=p);call('PATCH','/appointments/'+v,{'action':'reschedule','date':day,'startTime':'10:30'},p);call('PUT','/availability',{'status':'Unavailable'},d);assert not any(x['available'] for x in call('GET','/slots?doctorId=DOC-001&date='+day,h=p)['slots']);call('PUT','/availability',{'status':'Available'},d)
call('GET','/v8/admin',h=p,status=403);assert call('GET','/v8/admin',h=a)['doctors'];call('PATCH','/v8/admin',{'id':'DOC-001','fee':650},a);assert next(x for x in call('GET','/doctors',h=p)['doctors'] if x['id']=='DOC-001')['consultationFee']==650
call('PUT','/v8/password',{'current':'Demo123!','next':'TestNew123!'},p);call('POST','/auth/login',{'identifier':'patient','password':'TestNew123!'});print('PASS profile, notices, reschedule, availability, admin, password change')
