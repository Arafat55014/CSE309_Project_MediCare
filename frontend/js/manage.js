const content=$('content'),mode=new URLSearchParams(location.search).get('mode');
const req=(path,method='GET',body)=>A.apiFetch(path,{method,...(body===undefined?{}:{body:JSON.stringify(body)})});
function status(text){$('message').textContent=text;}
const guard=fn=>async e=>{try{await fn(e)}catch(err){status(err.message)}};
const values=form=>Object.fromEntries(new FormData(form));
function field(name,label,value='',type='text'){const l=document.createElement('label');l.textContent=label;const input=document.createElement('input');input.name=name;input.type=type;input.value=value??'';l.append(input);return l}
function button(text){const b=document.createElement('button');b.textContent=text;return b}
function section(title){const s=document.createElement('section');s.className='panel';const h=document.createElement('h2');h.textContent=title;s.append(h);content.append(s);return s}
async function profile(){ $('heading').textContent='My profile';const p=await req('/profile'),s=section('Personal information'),f=document.createElement('form');for(const [k,l] of [['fullName','Full name'],['phone','Phone'],...(u.role==='patient'?[['age','Age (optional)'],['gender','Gender (optional)'],['bloodGroup','Blood group (optional)'],['allergies','Known allergies (optional)']]:[])])f.append(field(k,l,p[k],k==='age'?'number':'text'));f.append(button('Save profile'));s.append(f);f.onsubmit=guard(async e=>{e.preventDefault();const data=await req('/profile','PATCH',values(f));A.setSession(A.getToken(),data);status('Profile saved');});const pw=section('Change password'),pf=document.createElement('form');pf.append(field('current','Current password','','password'),field('next','New password (at least 8 characters)','','password'),button('Change password'));pw.append(pf);pf.onsubmit=guard(async e=>{e.preventDefault();await req('/v8/password','PUT',values(pf));pf.reset();status('Password changed');});}
async function notices(){ $('heading').textContent='Notifications';const s=section('Updates'),list=await req('/v8/notices');for(const n of [...list].reverse()){const row=document.createElement('p');row.textContent=`${n.read?'Read':'New'} · ${n.text} · ${new Date(n.at).toLocaleString()}`;s.append(row)}if(!list.length)s.append('No notifications.');const b=button('Mark all read');b.onclick=guard(async()=>{await req('/v8/notices','PUT',{});content.replaceChildren();await notices()});s.append(b);}
async function admin(){
 requireRole('admin');$('heading').textContent='Administration';
 const data=await req('/v8/admin'),summary=section('Hospital summary');
 summary.textContent=`${data.patients} patient accounts · ${data.visits} visits · Recorded collections: BDT ${data.collection} (includes demo transactions)`;
 const wallets=section('Fictional demo wallets');
 wallets.append('Non-redeemable academic test credits only; resets do not represent real money.');
 const walletForm=document.createElement('form'),patientSelect=document.createElement('select');
 patientSelect.name='userId';patientSelect.required=true;
 for(const patient of data.patientAccounts||[])patientSelect.add(new Option(`${patient.fullName} · ${patient.username} · BDT ${patient.walletBalance.toFixed(2)}`,patient.id));
 const patientLabel=document.createElement('label');patientLabel.textContent='Patient demo account';patientLabel.append(patientSelect);
 const balance=field('balance','New virtual balance (BDT)','5000','number');
 balance.querySelector('input').min='0';balance.querySelector('input').max='1000000';balance.querySelector('input').step='0.01';balance.querySelector('input').required=true;
 walletForm.append(patientLabel,balance,button('Reset demo balance'));wallets.append(walletForm);
 walletForm.onsubmit=guard(async e=>{
  e.preventDefault();
  await req('/admin/demo-wallets/reset','POST',values(walletForm));
  content.replaceChildren();await admin();status('Fictional demo wallet balance reset and recorded.');
 });
 const d=section('Doctor directory');
 for(const doc of data.doctors){
  const form=document.createElement('form');
  form.append(field('fee',doc.full_name+' · '+doc.specialty,doc.consultationFee,'number'),button('Update fee'));
  form.onsubmit=guard(async e=>{e.preventDefault();await req('/v8/admin','PATCH',{id:doc.id,fee:values(form).fee});status('Fee updated')});
  d.append(form);
 }
 const a=section('Add doctor'),f=document.createElement('form');
 for(const [k,l,t] of [['name','Doctor name','text'],['specialty','Specialty','text'],['username','Username','text'],['fee','Fee (BDT)','number']])f.append(field(k,l,'',t));
 f.append(button('Create demo doctor'));a.append(f);
 f.onsubmit=guard(async e=>{e.preventDefault();await req('/v8/admin','POST',values(f));content.replaceChildren();await admin();status('Doctor created with classroom default password Demo123!; change it in My Profile.')});
}
guard(mode==='admin'?admin:mode==='notices'?notices:profile)();
