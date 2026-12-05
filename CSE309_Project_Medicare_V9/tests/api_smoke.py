import requests,datetime
base=__import__('os').environ.get('MEDICARE_URL','http://127.0.0.1:8000')+'/api'; day=(datetime.date.today()+datetime.timedelta(days=4)).isoformat()
def login(role,user):
 r=requests.post(base+'/auth/login',json={'role':role,'identifier':user,'password':'Demo123!'});r.raise_for_status();return {'Authorization':'Bearer '+r.json()['token']}
def call(h,m,p,b=None,status=200):
 r=requests.request(m,base+p,headers=h,json=b);assert r.status_code==status,(p,r.status_code,r.text);return r.json()
p=login('patient','patient');d=login('doctor','sarah');r=login('receptionist','receptionist');other=login('doctor','rahman');print('PASS 3 role login')
call(d,'PUT','/v4/schedule',{'date':day,'times':['10:30']});slots=call(p,'GET','/slots?doctorId=DOC-001&date='+day)['slots'];assert [s['time'] for s in slots if s['available']]==['10:30'];print('PASS custom schedule')
visit=call(p,'POST','/appointments',{'doctorId':'DOC-001','date':day,'startTime':'10:30'})['tokenCode'];call(p,'POST','/appointments',{'doctorId':'DOC-001','date':day,'startTime':'10:30'},400);call(other,'GET','/v4/visit/'+visit,status=404);print('PASS booking, duplicate prevention and role isolation')
call(p,'POST','/health/records',{'pulse_bpm':72});assert not call(d,'GET','/v4/visit/'+visit)['health'];call(p,'PUT','/v4/share',{'enabled':True});assert call(d,'GET','/v4/visit/'+visit)['health'][0]['pulse_bpm']==72;print('PASS health sharing')
call(d,'PATCH','/v4/visit/'+visit,{'action':'start'});call(d,'PATCH','/v4/visit/'+visit,{'action':'complete','notes':'Fictional demo'});v=call(d,'GET','/v4/visit/'+visit)['visit'];assert v['status']=='Completed';v['prescribedMedicines']=[{'name':'Fictional demo medicine','dosage':'Demo only'}];call(d,'PUT','/clinic/visits',[v]);assert any(x['uniqueId']==visit and x['prescribedMedicines'] for x in call(p,'GET','/clinic/visits'));print('PASS consultation and prescription transfer')
body={'visitId':visit,'index':0,'time':'10:30','startDate':day,'endDate':day,'confirm':True};call(p,'POST','/v4/import',body);call(p,'POST','/v4/import',body,409);assert call(p,'GET','/reminders')[0]['sourceVisit']==visit;print('PASS reminder import and duplicate prevention')
call(r,'PATCH','/v4/visit/'+visit,{'action':'payment','amount':500,'paid':True});assert call(r,'GET','/v4/visit/'+visit)['visit']['amount']==500;ps=call(r,'GET','/v4/patients');v=call(r,'POST','/v4/queue',{'patientId':ps[0]['id'],'doctorId':'DOC-002','date':day,'startTime':'09:00'});assert v['status']=='Waiting';print('PASS reception queue and billing')
