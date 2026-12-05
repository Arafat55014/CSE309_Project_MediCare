// Fictional accounts for local classroom demo only.
const Clinic = (() => {
  const doctors = [
    {id:'DOC-001',name:'Dr. Sarah Ahmed',department:'Medicine',username:'sarah'},
    {id:'DOC-002',name:'Dr. Rahman',department:'Cardiology',username:'rahman'},
    {id:'DOC-003',name:'Dr. Hasan',department:'Pediatrics',username:'hasan'},
    {id:'DOC-004',name:'Dr. Nusrat Khan',department:'Medicine',username:'nusrat'}
  ];
  const session = () => JSON.parse(sessionStorage.getItem('citycare_auth_user') || 'null');
  function request(method, data){const x=new XMLHttpRequest();x.open(method,'/api/clinic/visits',false);x.setRequestHeader('Authorization','Bearer '+sessionStorage.getItem('citycare_jwt_token'));x.setRequestHeader('Content-Type','application/json');x.send(data===undefined?null:JSON.stringify(data));if(x.status===401){location.replace('/login.html');throw Error('Sign in required');}if(x.status!==200)throw Error('Unable to save or load visits');return JSON.parse(x.responseText);}
  const patients = () => request('GET');
  const save = rows => request('PUT',rows);
  const doctor = id => doctors.find(d=>d.id===id);
  function requireRole(role) { const s=session(); if (!s || s.role!==role) { location.replace('/login.html'); throw Error('Demo role required'); } return s; }
  function logout(){fetch('/api/auth/logout',{method:'POST',headers:{Authorization:'Bearer '+sessionStorage.getItem('citycare_jwt_token')}});sessionStorage.removeItem('citycare_auth_user');sessionStorage.removeItem('citycare_jwt_token');sessionStorage.removeItem('activeVisitId');localStorage.removeItem('current_patient_user');localStorage.removeItem('activePatient');location.href='/login.html';}
  function doctorSelect(deptId,selectId){ const dept=document.getElementById(deptId), select=document.getElementById(selectId); const refresh=()=>{select.replaceChildren(new Option('Select doctor','')); doctors.filter(d=>d.department===dept.value).forEach(d=>select.add(new Option(d.name,d.id)));}; dept.addEventListener('change',refresh); refresh(); return refresh; }
  const norm = v => String(v||'').trim().toLowerCase();
  const phone = v => norm(v).replace(/[^0-9]/g,'').replace(/^880/,'0');
  function owns(p){const s=session(); if(!s||s.role!=='patient')return false; return p.patientAccount ? norm(p.patientAccount)===norm(s.username) : (norm(p.uniqueId)===norm(s.username)||(/^\+?[0-9 ]+$/.test(s.username)&&phone(p.phone)===phone(s.username)));}
  function viewPrescription(id){const p=patients().find(x=>x.uniqueId===id&&owns(x));if(!p||!p.prescribedMedicines?.length){alert('No saved prescription available.');return;} sessionStorage.setItem('patientPrescriptionId',id);location.href='patient_prescription.html';}
  return {doctors,session,patients,save,doctor,requireRole,logout,doctorSelect,owns,viewPrescription};
})();
