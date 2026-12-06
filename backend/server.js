const http=require('node:http'), fs=require('node:fs'), path=require('node:path'), crypto=require('node:crypto'), os=require('node:os');
const {loadProjectEnv}=require('./env');
const {createStorage}=require('./storage');
const {handleHealthTrackerApi}=require('./health-tracker-api');
const QRCode=require('qrcode');
loadProjectEnv();
const root=path.resolve(__dirname,'../frontend'), file=path.resolve(process.env.DATA_FILE||path.join(__dirname,'data.json'));
let storage=null,storageConfigurationError=null;
const configuredStorageProvider=process.env.DATABASE_PROVIDER||(process.env.DATA_FILE?'local':'supabase');
if(process.env.VERCEL==='1'&&process.env.NODE_ENV!=='test'&&configuredStorageProvider==='local'){
 storageConfigurationError=new Error('Vercel requires DATABASE_PROVIDER=supabase; local JSON storage is not durable in serverless functions.');
}else{
 try{storage=createStorage({env:process.env,localFile:file});}
 catch(error){storageConfigurationError=error;}
}
const host=String(process.env.HOST||'0.0.0.0').trim();
const demoPaymentEnabled=process.env.DEMO_PAYMENT_ENABLED!=='false';
const configuredQrSessionDuration=process.env.NODE_ENV==='test'?Number(process.env.QR_SESSION_TTL_MS||300000):300000;
if(!Number.isInteger(configuredQrSessionDuration)||configuredQrSessionDuration<1||configuredQrSessionDuration>300000)throw new Error('QR_SESSION_TTL_MS is only valid in tests and must be from 1 to 300000 milliseconds.');
const qrSessionDurationMs=configuredQrSessionDuration;
let doctors=[['DOC-001','Dr. Sarah Ahmed','Medicine','sarah'],['DOC-002','Dr. Rahman','Cardiology','rahman'],['DOC-003','Dr. Hasan','Pediatrics','hasan'],['DOC-004','Dr. Nusrat Khan','Medicine','nusrat']].map(([id,full_name,department_name,username])=>({id,full_name,department_name,username,specialty:department_name,qualification:'MBBS',experience_years:5,consultationFee:department_name==='Cardiology'?800:500}));
function hash(p,s=crypto.randomBytes(16).toString('hex')){return s+':'+crypto.scryptSync(p,s,64).toString('hex')}
function hashAuthToken(token){return crypto.createHash('sha256').update(token).digest('hex')}
function account(username,role,fullName,extra={}){return {username,role,fullName,id:crypto.randomUUID(),password:hash('Demo123!'),...extra}}
const initialDb={users:[account('patient','patient','Demo Patient',{phone:'01700000000',email:'patient@example.test',mrn:'MRN-001'}),account('receptionist','receptionist','Demo Receptionist'),...doctors.map(d=>account(d.username,'doctor',d.full_name,{doctorId:d.id}))],visits:[],consultations:[],consultationEvents:[],consultationReminderPreferences:{},paymentSessions:[],demoWallets:[],demoWalletTransactions:[],health:{},wellness:{},symptoms:{},labs:{},wellnessReminders:{},reminders:{}};
let db=null,sessions=new Map(),saveQueue=Promise.resolve(),saveFailure=null;
let initializationStatus='initializing',initializationStage='configure_storage',databaseStartupError=null;
let initializationAttempt=0,nextInitializationRetryAt=0,databaseReadyPromise=null;
const demoPaymentChallenges=new Map();
let qrPaymentQueue=Promise.resolve();
const jitsiDomain=String(process.env.JITSI_DOMAIN||'meet.jit.si').trim().toLowerCase();
if(!/^(?=.{1,253}$)[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?$/.test(jitsiDomain)||jitsiDomain.includes('..'))throw new Error('JITSI_DOMAIN must be a hostname without a scheme or path.');
const earlyJoinMinutes=Number(process.env.CONSULTATION_EARLY_JOIN_MINUTES||10);
if(!Number.isInteger(earlyJoinMinutes)||earlyJoinMinutes<0||earlyJoinMinutes>60)throw new Error('CONSULTATION_EARLY_JOIN_MINUTES must be an integer from 0 to 60.');
const presentationDemoMode=process.env.PRESENTATION_DEMO_MODE==='true';
const presentationDemoUsers=new Set(String(process.env.PRESENTATION_DEMO_USERNAMES||'patient,rahman').split(',').map(value=>value.trim().toLowerCase()).filter(Boolean));
function persist(){const snapshot=JSON.parse(JSON.stringify(db));const write=saveQueue.then(()=>{if(saveFailure)throw saveFailure;return storage.save(snapshot)}).catch(error=>{saveFailure||=error;throw error});saveQueue=write.catch(()=>{});return write}
async function flushPersistence(){await saveQueue;if(saveFailure)throw saveFailure}
const day=(n=0)=>new Date(Date.now()+6*3600000+n*86400000).toISOString().slice(0,10);
const slots=['09:00','09:30','10:00','10:30','11:00','11:30','14:00','14:30','15:00','15:30','16:00'];
function verifiedTelemedicinePayment(visit){return visit.consultationMode!=='telemedicine'||db.paymentIntents.some(intent=>intent.visitId===visit.uniqueId&&intent.status==='Paid'&&!!intent.transactionId&&intent.transactionId===visit.transactionId&&['demo','sandbox',undefined].includes(intent.mode)&&['demo-bkash','demo-nagad','bkash','demo-wallet'].includes(intent.providerId));}
async function initializeDatabase(){
 if(storageConfigurationError)throw storageConfigurationError;
 if(!storage)throw new Error('Database storage is unavailable.');
 initializationStage='read_database_state';
 db=await storage.load(initialDb);
 initializationStage='hydrate_application_state';
 db.schedules ||= {};db.sharing ||= {};db.availability ||= {};db.notices ||= {};db.paymentIntents ||= [];db.paymentSessions ||= [];db.demoWallets ||= [];db.demoWalletTransactions ||= [];db.consultations ||= [];db.consultationEvents ||= [];db.consultationReminderPreferences ||= {};db.sessions ||= {};db.wellness ||= {};db.symptoms ||= {};db.labs ||= {};db.wellnessReminders ||= {};
 if(!db.demoSeedV3){const patient=db.users.find(u=>u.username==='patient');for(const d of doctors){for(const [i,name] of ['Demo Patient','Sample Patient A','Sample Patient B'].entries()){const id='DEMO-'+d.id+'-'+i;db.visits.push({uniqueId:id,name,patientAccount:i===0?'patient':'',doctorId:d.id,doctorName:d.full_name,department:d.department_name,date:day(i===2?0:1),startTime:slots[i],status:i===2?'Completed':i===0?'Confirmed':'Waiting',consultationMode:'telemedicine',room_code:'ROOM-'+id,complaints:'Fictional consultation example',paymentStatus:'Unpaid',...(i===2?{diagnosis:['Demo consultation completed'],prescriptionDate:day(),prescribedBy:d.full_name}: {})});}}if(patient)db.visits.push({uniqueId:'DEMO-RX',name:patient.fullName,patientAccount:'patient',doctorId:doctors[0].id,doctorName:doctors[0].full_name,date:day(-1),status:'Completed',prescribedBy:doctors[0].full_name,prescriptionDate:day(-1),diagnosis:['Fictional record'],prescribedMedicines:[{name:'Demo medicine (not a real medication)',dosage:'Example only'}]});db.demoSeedV3=true;}
 db.doctors ||= doctors;doctors=db.doctors;if(!db.users.some(x=>x.role==='admin'))db.users.push(account('admin','admin','Demo Administrator'));
 sessions=new Map(Object.entries(db.sessions));for(const [token,session] of sessions)if(!session||session.expires<=Date.now())sessions.delete(token);db.sessions=Object.fromEntries(sessions);
 for(const visit of db.visits)if(visit.consultationMode==='telemedicine'&&visit.status==='Confirmed'&&!verifiedTelemedicinePayment(visit))visit.status='Waiting';
 for(const visit of db.visits)if(visit.consultationMode==='telemedicine'&&['Confirmed','In-Consultation','Completed'].includes(visit.status)&&verifiedTelemedicinePayment(visit))ensureConsultationForVisit(visit);
 initializationStage='persist_initialized_state';
 await persist();await flushPersistence();
}
const publicUser=({password,...u})=>({...u,patientId:u.role==='patient'?u.id:null});
function rememberAuthUser(user){
 const index=db.users.findIndex(item=>item.id===user.id);
 if(index<0)db.users.push(user);
 else db.users[index]={...db.users[index],...user};
}
function rememberAuthSession(key,userId,expires){
 sessions.set(key,{id:userId,expires});
 db.sessions=Object.fromEntries(sessions);
}
function authSessionResponse(user,token,expires,key){
 rememberAuthUser(user);
 rememberAuthSession(key,user.id,expires);
 return {token,user:publicUser(user)};
}
async function login(user){
 const token=crypto.randomBytes(32).toString('hex'),expires=Date.now()+8*3600000;
 const key=storage.mode==='supabase'?hashAuthToken(token):token;
 if(storage.mode==='supabase'){
  await storage.createAuthSession(key,user.id,new Date(expires).toISOString());
 }else{
  rememberAuthSession(key,user.id,expires);
  await persist();
 }
 return authSessionResponse(user,token,expires,key);
}
const fail=(status,message)=>{throw Object.assign(Error(message),{status})};
function enrich(v,u){const x=db.users.find(p=>p.username===v.patientAccount);let out={...v};if(x&&u.role==='doctor'){for(const k of ['age','gender','phone','bloodGroup','allergies'])out[k]=x[k]??null;}if(u.role==='patient'&&v.prescriptionState==='Draft'){for(const k of ['diagnosis','prescribedMedicines','prescriptionComplaints','tests','advices','followup','prescribedBy','prescriptionDate'])delete out[k];}return out;}
function notify(v,text){const patient=db.users.find(x=>x.username===v.patientAccount);if(patient)(db.notices[patient.id]||=[]).push({id:crypto.randomUUID(),text,at:new Date().toISOString(),read:false});}
const owns=(v,u)=>v.patientAccount===u.username; const visible=(v,u)=>u.role==='receptionist'||(u.role==='doctor'?v.doctorId===u.doctorId:u.role==='patient'&&owns(v,u));
function appointmentInstant(date,time){
 if(!validDate(date)||!/^([01]\d|2[0-3]):[0-5]\d$/.test(time||''))return null;
 const value=Date.parse(`${date}T${time}:00+06:00`);
 return Number.isFinite(value)?value:null;
}
function notifyOnce(userId,key,text){
 if(!userId)return false;
 const rows=db.notices[userId]||=[];
 if(rows.some(row=>row.id===key))return false;
 rows.push({id:key,text,at:new Date().toISOString(),read:false});
 return true;
}
function recordConsultationEvent(consultation,type,actorId=null,previousScheduledAt=null){
 const event={id:crypto.randomUUID(),consultationId:consultation.id,appointmentId:consultation.appointmentId,actorId,type,previousScheduledAt,scheduledAt:consultation.scheduledAt,createdAt:new Date().toISOString()};
 db.consultationEvents.push(event);
 return event;
}
function notifyConsultation(consultation,key,text){
 const visit=db.visits.find(item=>item.uniqueId===consultation.appointmentId);
 const patient=db.users.find(item=>item.role==='patient'&&item.username===visit?.patientAccount);
 const doctor=doctors.find(item=>item.id===consultation.doctorId);
 const doctorUser=db.users.find(item=>item.role==='doctor'&&item.username===doctor?.username);
 if(patient)notifyOnce(patient.id,`consultation:${consultation.id}:${key}:${patient.id}`,text);
 if(doctorUser)notifyOnce(doctorUser.id,`consultation:${consultation.id}:${key}:${doctorUser.id}`,text);
}
function ensureConsultationForVisit(visit){
 if(visit.consultationMode!=='telemedicine')return null;
 const existing=db.consultations.find(item=>item.appointmentId===visit.uniqueId);
 if(existing)return existing;
 const patient=db.users.find(item=>item.role==='patient'&&item.username===visit.patientAccount);
 const doctor=doctors.find(item=>item.id===visit.doctorId);
 const startsAt=appointmentInstant(visit.date,visit.startTime);
 if(!patient||!doctor||startsAt===null)fail(409,'Cannot create consultation without its patient, doctor, and valid Dhaka appointment time');
 const meetingRoomId=`Medicare-Consultation-${crypto.randomUUID()}`;
 const status=visit.status==='In-Consultation'?'In Progress':visit.status==='Completed'?'Completed':visit.status==='Cancelled'?'Cancelled':'Scheduled';
 const consultation={
  id:crypto.randomUUID(),appointmentId:visit.uniqueId,patientId:patient.id,doctorId:doctor.id,
  meetingProvider:'jitsi',meetingRoomId,meetingURL:`https://${jitsiDomain}/${meetingRoomId}`,
  scheduledAt:new Date(startsAt).toISOString(),scheduledEndAt:new Date(startsAt+30*60000).toISOString(),
  durationMinutes:30,status,createdAt:new Date().toISOString(),updatedAt:new Date().toISOString(),
  ...(visit.startedAt?{startedAt:visit.startedAt}:{}),...(visit.endedAt?{endedAt:visit.endedAt}:{})
 };
 db.consultations.push(consultation);
 recordConsultationEvent(consultation,'Scheduled');
 notifyConsultation(consultation,'room-available','Telemedicine appointment confirmed. Your Medicare consultation room is ready.');
 return consultation;
}
function consultationView(consultation,visit,now=Date.now()){
 const doctor=doctors.find(item=>item.id===consultation.doctorId);
 const startsAt=Date.parse(consultation.scheduledAt),endsAt=Date.parse(consultation.scheduledEndAt);
 const joinWindowAt=startsAt-earlyJoinMinutes*60000;
 const active=['Scheduled','Waiting','Rescheduled','In Progress'].includes(consultation.status);
 return {
  id:consultation.id,appointmentId:visit.uniqueId,patientId:consultation.patientId,doctorId:consultation.doctorId,patientName:visit.name,doctorName:visit.doctorName,
  specialty:doctor?.specialty||visit.department||'Consultation',doctorImage:'/images/doctor-placeholder.svg',
  scheduledAt:consultation.scheduledAt,scheduledEndAt:consultation.scheduledEndAt,
  durationMinutes:consultation.durationMinutes,status:consultation.status,
  appointmentStatus:visit.status,  paymentStatus:visit.paymentMode==='Demo'?'Demo Paid':visit.paymentMode==='Demo Wallet'?'Demo Wallet Paid':visit.paymentMode==='bKash Sandbox'?'Sandbox Paid':visit.paymentStatus,
  fee:Number(visit.amount||0),doctorJoinedAt:consultation.doctorJoinedAt||null,
  patientJoinedAt:consultation.patientJoinedAt||null,startedAt:consultation.startedAt||null,
  endedAt:consultation.endedAt||null,joinAvailableAt:new Date(joinWindowAt).toISOString(),
  canJoin:active&&visit.status!=='Cancelled'&&visit.status!=='Completed'&&Number.isFinite(startsAt)&&Number.isFinite(endsAt)&&now>=joinWindowAt&&(now<=endsAt||consultation.status==='In Progress'),
  meetingAvailable:active&&Boolean(consultation.meetingRoomId)
 };
}
function refreshConsultation(consultation,visit,now=Date.now()){
 let changed=false;
 const endsAt=Date.parse(consultation.scheduledEndAt),startsAt=Date.parse(consultation.scheduledAt);
 if(['Scheduled','Waiting','Rescheduled'].includes(consultation.status)&&!consultation.startedAt&&Number.isFinite(endsAt)&&now>endsAt&&visit.status!=='Cancelled'){
  consultation.status='Missed';consultation.updatedAt=new Date(now).toISOString();
  recordConsultationEvent(consultation,'Missed');
  notifyConsultation(consultation,'missed','Your scheduled consultation time passed without a start. Contact the clinic to rebook.');
  changed=true;
 }
 if(!['Scheduled','Waiting','Rescheduled'].includes(consultation.status)||!Number.isFinite(startsAt))return changed;
 const until=startsAt-now;
 for(const userId of [consultation.patientId,db.users.find(user=>user.role==='doctor'&&user.doctorId===consultation.doctorId)?.id].filter(Boolean)){
  const preference=db.consultationReminderPreferences[userId]||{enabled:true,reminderMinutes:30};
  if(!preference.enabled)continue;
  const scheduleKey=consultation.scheduledAt.replace(/[^0-9]/g,'');
  if(until>0&&until<=Number(preference.reminderMinutes||30)*60000){
   changed=notifyOnce(userId,`consultation:${consultation.id}:reminder-${scheduleKey}-${userId}`,'You have an upcoming Medicare consultation at the scheduled time.')||changed;
  }
  if(until>0&&until<=10*60000){
   changed=notifyOnce(userId,`consultation:${consultation.id}:starting-soon-${scheduleKey}-${userId}`,'Your Medicare consultation is starting soon. Enter the waiting room.')||changed;
  }
 }
 return changed;
}
function presentationDemoAllowed(user){
 return presentationDemoMode&&presentationDemoUsers.has(String(user.username||'').toLowerCase());
}
function dhakaDateAndTime(timestamp){
 const dateParts=Object.fromEntries(new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Dhaka',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date(timestamp)).map(part=>[part.type,part.value]));
 const timeParts=Object.fromEntries(new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Dhaka',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(new Date(timestamp)).map(part=>[part.type,part.value]));
 return {date:`${dateParts.year}-${dateParts.month}-${dateParts.day}`,time:`${timeParts.hour}:${timeParts.minute}`};
}
function presentationSlotAvailable(intent){
 const startsAt=appointmentInstant(intent.date,intent.startTime);
 if(startsAt===null)return false;
 const endsAt=startsAt+Number(intent.durationMinutes||30)*60000;
 const visitsOccupied=db.visits.some(visit=>{
  if(visit.doctorId!==intent.doctorId||['Cancelled','Completed'].includes(visit.status))return false;
  const visitStart=appointmentInstant(visit.date,visit.startTime);
  return visitStart!==null&&startsAt<visitStart+30*60000&&visitStart<endsAt;
 });
 const paymentOccupied=db.paymentIntents.some(item=>{
  if(item.id===intent.id||item.doctorId!==intent.doctorId||item.status!=='Pending'||item.expiresAt<=Date.now())return false;
  const paymentStart=appointmentInstant(item.date,item.startTime);
  return paymentStart!==null&&startsAt<paymentStart+Number(item.durationMinutes||30)*60000&&paymentStart<endsAt;
 });
 return !visitsOccupied&&!paymentOccupied;
}
function rotateConsultationRoom(consultation){
 consultation.meetingRoomId=`Medicare-Consultation-${crypto.randomUUID()}`;
 consultation.meetingURL=`https://${jitsiDomain}/${consultation.meetingRoomId}`;
 consultation.doctorJoinedAt=undefined;
 consultation.patientJoinedAt=undefined;
 consultation.startedAt=undefined;
 consultation.endedAt=undefined;
 consultation.status='Scheduled';
 consultation.updatedAt=new Date().toISOString();
}
function consultationForUser(id,user){
 const consultation=db.consultations.find(item=>item.id===id);
 if(!consultation)fail(404,'Consultation not found');
 const visit=db.visits.find(item=>item.uniqueId===consultation.appointmentId);
 if(!visit||!((user.role==='patient'&&owns(visit,user))||(user.role==='doctor'&&user.doctorId===consultation.doctorId)))fail(404,'Consultation not found');
 return {consultation,visit};
}
function listConsultationsForUser(user,history){
 let changed=false;
 const items=[];
 for(const consultation of db.consultations){
  const visit=db.visits.find(item=>item.uniqueId===consultation.appointmentId);
  if(!visit||!((user.role==='patient'&&owns(visit,user))||(user.role==='doctor'&&user.doctorId===consultation.doctorId)))continue;
  changed=refreshConsultation(consultation,visit)||changed;
  const isHistory=['Completed','Cancelled','Missed'].includes(consultation.status);
  if(isHistory===history)items.push(consultationView(consultation,visit));
 }
 items.sort((left,right)=>Date.parse(left.scheduledAt)-Date.parse(right.scheduledAt));
 return {items,changed};
}
const escape=s=>typeof s==='string'?s.replace(/[<>&"']/g,c=>({'<':'&lt;','>':'&gt;','&':'&amp;','"':'&quot;',"'":'&#39;'}[c])):s;
const clean=v=>v;
const {validDate,validReminder,phoneKey,passwordMatches,profileFields}=require('./validation');
const {getPaymentAdapter,createBkashAdapter}=require('./payment-adapters');
const {matchesBkashPayment,isVerifiedBkashPayment}=require('./payment-verification');
const bkash=createBkashAdapter();
const attempts=new Map();
async function body(req){let s='';for await(const c of req){s+=c;if(s.length>1e6)fail(413,'Request too large')}try{const x=s?JSON.parse(s):{};if(!x||typeof x!=='object')fail(400,'JSON object or array required');return x}catch{fail(400,'Invalid JSON')}}
function serializedQrOperation(work){
 if(storage.mode!=='local')return work();
 const operation=qrPaymentQueue.then(work);
 qrPaymentQueue=operation.then(()=>undefined,()=>undefined);
 return operation;
}
function privateLanHost(hostname){
 const normalized=hostname.toLowerCase().replace(/^\[|\]$/g,'');
 if(normalized.endsWith('.local'))return true;
 const octets=normalized.split('.').map(Number);
 if(octets.length!==4||octets.some(value=>!Number.isInteger(value)||value<0||value>255))return false;
 return octets[0]===10||(octets[0]===172&&octets[1]>=16&&octets[1]<=31)||(octets[0]===192&&octets[1]===168);
}
function detectLanIPv4(){
 const ignored=/(bridge|docker|vmnet|virtualbox|vbox|utun|tun|tap|tailscale|wireguard|^wg|virbr|podman|awdl|llw)/i;
 const candidates=Object.entries(os.networkInterfaces()).flatMap(([name,addresses])=>
  ignored.test(name)?[]:(addresses||[])
   .filter(address=>address.family==='IPv4'&&!address.internal&&privateLanHost(address.address))
   .map(address=>({name,address:address.address}))
 );
 const priority=name=>/^(wlan|wifi|wi-fi|wlp|wl)/i.test(name)?0:/^en0$/i.test(name)?1:/^(en|eth)/i.test(name)?2:3;
 candidates.sort((a,b)=>priority(a.name)-priority(b.name));
 return candidates[0]?.address||'';
}
function qrBaseUrl(){
 if(!demoPaymentEnabled)fail(503,'Medicare academic QR payments are disabled');
 const deploymentHost=process.env.VERCEL_URL||process.env.VERCEL_PROJECT_PRODUCTION_URL;
 const configured=String(process.env.APP_BASE_URL||(deploymentHost?`https://${deploymentHost}`:'')).trim();
 let parsed;
 if(configured){
  try{parsed=new URL(configured)}catch{fail(500,'APP_BASE_URL must be a valid absolute URL');}
 }else{
  const address=detectLanIPv4();
  if(address)parsed=new URL(`http://${address}:${Number(process.env.PORT||8000)}`);
  else if(process.env.NODE_ENV==='test')parsed=new URL(`http://127.0.0.1:${Number(process.env.PORT||8000)}`);
  else fail(503,'Set APP_BASE_URL to the HTTPS deployment URL or a reachable trusted LAN address; no private LAN address was detected.');
 }
 if(!['https:','http:'].includes(parsed.protocol)||parsed.username||parsed.password||parsed.search||parsed.hash)fail(500,'APP_BASE_URL must be a plain HTTPS or trusted-LAN HTTP URL without credentials, query, or fragment.');
 const loopback=['localhost','127.0.0.1','[::1]'].includes(parsed.hostname.toLowerCase());
 if(loopback&&process.env.NODE_ENV!=='test'){
  const address=detectLanIPv4();
  if(address)parsed=new URL(`http://${address}:${parsed.port||Number(process.env.PORT||8000)}`);
  else if(process.env.NODE_ENV!=='test')fail(503,'APP_BASE_URL points to this device only. Set it to the device LAN IP or configure a reachable trusted LAN address.');
 }
 if(parsed.protocol==='http:'&&process.env.NODE_ENV!=='test'&&!privateLanHost(parsed.hostname))fail(503,'Use HTTPS for deployed QR payments, or HTTP only with a private LAN IP or .local hostname.');
 return parsed.toString().replace(/\/+$/,'');
}
function newQrToken(){return crypto.randomBytes(32).toString('base64url');}
function qrTokenHash(token){return crypto.createHash('sha256').update(token).digest('hex');}
function sameQrToken(token,hash){
 if(typeof token!=='string'||token.length<40||token.length>64||!/^[A-Za-z0-9_-]+$/.test(token)||typeof hash!=='string')return false;
 const actual=Buffer.from(qrTokenHash(token),'hex'),expected=Buffer.from(hash,'hex');
 return actual.length===expected.length&&crypto.timingSafeEqual(actual,expected);
}
function qrWalletForUser(userId){return db.demoWallets.find(wallet=>wallet.userId===userId);}
async function reloadQrDatabase(){
 if(storage.mode!=='supabase')return;
 const fresh=await storage.load(initialDb);
 if(!fresh)fail(500,'Supabase returned no Medicare state after the payment transaction.');
 db=fresh;
 db.paymentSessions||=[];db.demoWallets||=[];db.demoWalletTransactions||=[];
 db.consultations||=[];db.consultationEvents||=[];db.consultationReminderPreferences||={};
 sessions=new Map(Object.entries(db.sessions||{}));
 doctors=db.doctors||doctors;
}
async function ensureQrWallet(user){
 if(storage.mode==='supabase'){
  await storage.rpc('ensure_demo_wallet',{p_wallet_id:`wallet:${user.id}`,p_user_id:user.id});
  await reloadQrDatabase();
  const wallet=qrWalletForUser(user.id);
  if(!wallet)fail(500,'Supabase did not return the Medicare demo wallet after initialization.');
  return wallet;
 }
 let wallet=qrWalletForUser(user.id);
 if(!wallet){
  const now=new Date().toISOString();
  wallet={id:`wallet:${user.id}`,userId:user.id,virtualBalance:5000,currency:'BDT',createdAt:now,updatedAt:now};
  db.demoWallets.push(wallet);
  await persist();
 }
 return wallet;
}
function makeQrPaymentPageUrl(token){return `${qrBaseUrl()}/telemedicine/demo-pay.html?token=${encodeURIComponent(token)}`;}
function qrAppointmentDetails(session){
 const visit=db.visits.find(item=>item.uniqueId===session.appointmentId);
 const doctor=doctors.find(item=>item.id===visit?.doctorId);
 return {visit,doctor};
}
async function expireQrPayment(session){
 if(session.status!=='Pending'||session.expiresAt>Date.now())return session;
 if(storage.mode==='supabase'){
  await storage.rpc('expire_demo_qr_payment',{p_session_id:session.id,p_patient_id:session.patientId});
  await reloadQrDatabase();
  return db.paymentSessions.find(item=>item.id===session.id)||session;
 }
 session.status='Expired';session.updatedAt=new Date().toISOString();
 const intent=db.paymentIntents.find(item=>item.id===session.paymentIntentId);
 if(intent)intent.status='Expired';
 const {visit}=qrAppointmentDetails(session);
 if(visit)visit.paymentStatus='Expired';
 await persist();
 return session;
}
async function ensureQrConsultation(session){
 const {visit}=qrAppointmentDetails(session);
 if(!visit||session.status!=='Completed')return null;
 const existing=db.consultations.find(item=>item.appointmentId===visit.uniqueId);
 if(existing)return existing;
 if(storage.mode==='supabase'){
  const roomId=`Medicare-Consultation-${crypto.randomUUID()}`;
  const result=await storage.rpc('ensure_qr_demo_consultation',{
   p_appointment_id:visit.uniqueId,
   p_consultation_id:crypto.randomUUID(),
   p_room_id:roomId,
   p_meeting_url:`https://${jitsiDomain}/${roomId}`
  });
  if(result?.status==='not_ready')return null;
  await reloadQrDatabase();
  return db.consultations.find(item=>item.appointmentId===visit.uniqueId)||null;
 }
 return ensureConsultationForVisit(visit);
}
function qrSessionView(session){
 const {visit,doctor}=qrAppointmentDetails(session);
 const consultation=db.consultations.find(item=>item.appointmentId===session.appointmentId);
 return {
  id:session.id,status:session.status,paymentReference:session.paymentReference,
  amount:Number(session.amount),currency:'BDT',expiresAt:new Date(session.expiresAt).toISOString(),
  doctorName:doctor?.full_name||visit?.doctorName||'Medicare doctor',
  appointmentDate:visit?.date||'',startTime:visit?.startTime||'',
  transactionId:session.transactionId||null,
  consultationId:consultation?.id||null,consultationReady:Boolean(consultation)
 };
}
function qrReceipt(session,user){
 const {visit,doctor}=qrAppointmentDetails(session);
 if(!visit||session.status!=='Completed'||!session.transactionId)fail(409,'Receipt is available only after Medicare confirms the demo wallet payment.');
 return {
  merchant:'Medicare',paymentReference:session.paymentReference,
  transactionId:session.transactionId,patientName:user.fullName,
  doctorName:doctor?.full_name||visit.doctorName,
  amount:Number(session.amount),currency:'BDT',appointmentDate:visit.date,startTime:visit.startTime,
  paidAt:session.completedAt||visit.paidAt,status:'Payment Successful',
  paymentMethod:'Medicare QR Demo Wallet',
  note:'Academic simulation only. No real money was transferred.'
 };
}
async function createQrSession(body,user){
 return serializedQrOperation(async()=>{
  qrBaseUrl();
  const doctor=doctors.find(item=>item.id===body.doctorId);
  const isPresentation=body.presentationDemo===true;
  if(isPresentation&&(!presentationDemoAllowed(user)||!doctor||!presentationDemoUsers.has(String(doctor.username||'').toLowerCase())))fail(403,'Choose an authorized fictional presentation patient and doctor.');
  if(!doctor||db.availability[doctor.id]==='Unavailable')fail(409,'Choose an available doctor and future appointment slot.');
  const amount=Number(doctor.consultationFee);
  if(!Number.isFinite(amount)||amount<=0)fail(409,'The consultation fee is not configured.');
  const now=Date.now(),expiresAt=now+qrSessionDurationMs;
  if(isPresentation){
   const startsAt=appointmentInstant(body.date,body.startTime);
   const candidate={id:'presentation-candidate',doctorId:doctor.id,date:body.date,startTime:body.startTime,status:'Pending',expiresAt,durationMinutes:30};
   if(startsAt===null||startsAt<=now||!presentationSlotAvailable(candidate))fail(409,'The short-notice presentation slot is no longer available.');
  }else if(!validSlot(body.date,body.startTime,doctor.id))fail(409,'Choose an available doctor and future appointment slot.');
  const sessionId=crypto.randomUUID(),appointmentId=crypto.randomUUID(),paymentIntentId=crypto.randomUUID();
  const paymentReference=`MEDQR-${crypto.randomBytes(8).toString('hex').toUpperCase()}`;
  const token=newQrToken(),tokenHash=qrTokenHash(token),paymentURL=makeQrPaymentPageUrl(token);
  const qrDataUrl=await QRCode.toDataURL(paymentURL,{errorCorrectionLevel:'M',margin:4,width:400});
  if(storage.mode==='supabase'){
   const result=await storage.rpc('create_demo_qr_payment',{
    p_appointment_id:appointmentId,p_payment_intent_id:paymentIntentId,p_session_id:sessionId,
    p_patient_id:user.id,p_doctor_id:doctor.id,p_appointment_date:body.date,p_start_time:body.startTime,
    p_expires_at:new Date(expiresAt).toISOString(),p_token_hash:tokenHash,p_payment_reference:paymentReference
   });
   if(result?.status!=='created'){
    const messages={invalid_patient:'Patient account is unavailable.',doctor_unavailable:'This doctor is not accepting appointments.',invalid_fee:'The consultation fee is not configured.',invalid_session:'Could not create a valid payment session.'};
    fail(result?.status==='doctor_unavailable'?409:result?.status==='invalid_fee'?409:400,messages[result?.status]||'Unable to create the demo payment session.');
   }
   await reloadQrDatabase();
  }else{
   const current=Date.now(),expiry=current+qrSessionDurationMs;
   const visit={uniqueId:appointmentId,name:user.fullName,patientAccount:user.username,doctorId:doctor.id,doctorName:doctor.full_name,department:doctor.specialty,date:body.date,startTime:body.startTime,status:'Waiting',consultationMode:'telemedicine',complaints:null,amount,paymentStatus:'Pending',paymentMode:'Demo Wallet',paymentMethod:'Medicare QR Demo Wallet',createdAt:new Date(current).toISOString()};
   const intent={id:paymentIntentId,patientId:user.id,doctorId:doctor.id,visitId:appointmentId,date:body.date,startTime:body.startTime,method:'Demo bKash',providerId:'demo-wallet',mode:'demo',amount,status:'Pending',presentationDemo:isPresentation,createdAt:new Date(current).toISOString(),expiresAt:expiry};
   const session={id:sessionId,appointmentId,patientId:user.id,paymentIntentId,amount,tokenHash,paymentReference,status:'Pending',expiresAt:expiry,createdAt:new Date(current).toISOString(),updatedAt:new Date(current).toISOString()};
   db.visits.push(visit);db.paymentIntents.push(intent);db.paymentSessions.push(session);
   await ensureQrWallet(user);
   await persist();
  }
  const session=db.paymentSessions.find(item=>item.id===sessionId);
  if(!session)fail(500,'The payment session was created but could not be reloaded.');
  return {...qrSessionView(session),appointmentId,qrDataUrl,paymentURL};
 });
}
async function regenerateQrSession(session,user){
 return serializedQrOperation(async()=>{
  if(!session||session.patientId!==user.id)fail(404,'Payment session not found.');
  if(session.status==='Pending'&&session.expiresAt<=Date.now())session=await expireQrPayment(session);
  if(!['Expired','Failed'].includes(session.status))fail(409,'Only an expired or failed payment session can be regenerated.');
  const {visit,doctor}=qrAppointmentDetails(session);
  if(!visit||visit.status!=='Waiting'||visit.paymentMode!=='Demo Wallet')fail(409,'This appointment can no longer be paid.');
  if(!doctor||db.availability[doctor.id]==='Unavailable')fail(409,'The assigned doctor is not accepting appointments.');
  const token=newQrToken(),tokenHash=qrTokenHash(token),newSessionId=crypto.randomUUID(),paymentIntentId=crypto.randomUUID();
  const paymentReference=`MEDQR-${crypto.randomBytes(8).toString('hex').toUpperCase()}`;
  const expiresAt=Date.now()+qrSessionDurationMs,paymentURL=makeQrPaymentPageUrl(token);
  const qrDataUrl=await QRCode.toDataURL(paymentURL,{errorCorrectionLevel:'M',margin:4,width:400});
  if(storage.mode==='supabase'){
   const result=await storage.rpc('regenerate_demo_qr_payment',{
    p_old_session_id:session.id,p_patient_id:user.id,p_payment_intent_id:paymentIntentId,
    p_session_id:newSessionId,p_token_hash:tokenHash,p_payment_reference:paymentReference,
    p_expires_at:new Date(expiresAt).toISOString()
   });
   if(result?.status!=='created')fail(result?.status==='doctor_unavailable'?409:409,'The payment session cannot be regenerated for this appointment.');
   await reloadQrDatabase();
  }else{
   const intent={id:paymentIntentId,patientId:user.id,doctorId:doctor.id,visitId:visit.uniqueId,date:visit.date,startTime:visit.startTime,method:'Demo bKash',providerId:'demo-wallet',mode:'demo',amount:Number(visit.amount),status:'Pending',createdAt:new Date().toISOString(),expiresAt};
   const next={id:newSessionId,appointmentId:visit.uniqueId,patientId:user.id,paymentIntentId,amount:Number(visit.amount),tokenHash,paymentReference,status:'Pending',expiresAt,createdAt:new Date().toISOString(),updatedAt:new Date().toISOString()};
   visit.paymentStatus='Pending';db.paymentIntents.push(intent);db.paymentSessions.push(next);await persist();
  }
  const next=db.paymentSessions.find(item=>item.id===newSessionId);
  if(!next)fail(500,'The regenerated payment session could not be reloaded.');
  return {...qrSessionView(next),appointmentId:next.appointmentId,qrDataUrl,paymentURL};
 });
}
async function confirmQrPayment(session,user,token){
 return serializedQrOperation(async()=>{
  if(!session||session.patientId!==user.id||!sameQrToken(token,session.tokenHash))fail(404,'Payment authorization is invalid or has expired.');
  if(session.status==='Completed'){
   let consultationReady=Boolean(db.consultations.find(item=>item.appointmentId===session.appointmentId));
   if(!consultationReady){
    try{consultationReady=Boolean(await ensureQrConsultation(session));}
    catch(error){console.error('Retryable QR consultation-room creation failure:',error.message);}
   }
   const wallet=await ensureQrWallet(user);
   return {status:'Completed',transactionId:session.transactionId,balance:Number(wallet.virtualBalance),consultationReady};
  }
  if(session.status==='Pending'&&session.expiresAt<=Date.now())session=await expireQrPayment(session);
  if(session.status!=='Pending')fail(409,`This payment session is ${session.status.toLowerCase()}.`);
  const {visit}=qrAppointmentDetails(session),intent=db.paymentIntents.find(item=>item.id===session.paymentIntentId);
  const wallet=qrWalletForUser(user.id);
  if(!visit||!intent||!wallet||visit.patientAccount!==user.username||visit.status!=='Waiting'||visit.consultationMode!=='telemedicine'||visit.paymentMode!=='Demo Wallet'||Number(visit.amount)!==Number(session.amount)||Number(intent.amount)!==Number(session.amount)||intent.providerId!=='demo-wallet'||intent.status!=='Pending')fail(409,'Payment details changed; this session cannot be completed.');
  const transactionId=`MEDQR-TXN-${crypto.randomUUID().replace(/-/g,'').slice(0,20).toUpperCase()}`;
  const failureReference=`MEDQR-FAIL-${crypto.randomUUID().replace(/-/g,'').slice(0,20).toUpperCase()}`;
  if(storage.mode==='supabase'){
   const result=await storage.rpc('complete_demo_qr_payment',{
    p_session_id:session.id,p_token_hash:session.tokenHash,p_patient_id:user.id,
    p_transaction_id:transactionId,p_failure_reference:failureReference
   });
   await reloadQrDatabase();
   if(result?.status==='insufficient_balance')fail(402,'Insufficient Medicare demo-wallet credits. No money was deducted.');
   if(result?.status==='Expired')fail(409,'The payment session expired. Regenerate a QR code to try again.');
   if(result?.status==='forbidden'||result?.status==='not_found')fail(404,'Payment authorization is invalid.');
   if(result?.status!=='Completed')fail(409,'Payment could not be completed: '+String(result?.status||'unknown status'));
   session=db.paymentSessions.find(item=>item.id===session.id)||session;
  }else{
   const before=Number(wallet.virtualBalance);
   if(before<Number(session.amount)){
    session.status='Failed';session.updatedAt=new Date().toISOString();intent.status='Failed';intent.failureReason='Insufficient demo wallet balance';visit.paymentStatus='Failed';
    db.demoWalletTransactions.push({id:failureReference,walletId:wallet.id,paymentSessionId:session.id,appointmentId:visit.uniqueId,transactionReference:failureReference,type:'payment',amount:Number(session.amount),balanceBefore:before,balanceAfter:before,status:'Failed',createdAt:new Date().toISOString()});
    await persist();fail(402,'Insufficient Medicare demo-wallet credits. No money was deducted.');
   }
   wallet.virtualBalance=before-Number(session.amount);wallet.updatedAt=new Date().toISOString();
   db.demoWalletTransactions.push({id:transactionId,walletId:wallet.id,paymentSessionId:session.id,appointmentId:visit.uniqueId,transactionReference:transactionId,type:'payment',amount:Number(session.amount),balanceBefore:before,balanceAfter:wallet.virtualBalance,status:'Completed',createdAt:new Date().toISOString()});
   session.status='Completed';session.transactionId=transactionId;session.completedAt=new Date().toISOString();session.updatedAt=session.completedAt;
   intent.status='Paid';intent.transactionId=transactionId;intent.paidAt=session.completedAt;intent.visitId=visit.uniqueId;
   visit.status='Confirmed';visit.paymentStatus='Paid';visit.paymentMode='Demo Wallet';visit.paymentMethod='Medicare QR Demo Wallet';visit.transactionId=transactionId;visit.paidAt=session.completedAt;
   try{ensureConsultationForVisit(visit);}catch(error){console.error('Retryable QR consultation-room creation failure:',error.message);}
   await persist();
  }
  let consultationReady=Boolean(db.consultations.find(item=>item.appointmentId===session.appointmentId));
  if(!consultationReady){
   try{consultationReady=Boolean(await ensureQrConsultation(session));}
   catch(error){console.error('Retryable QR consultation-room creation failure:',error.message);}
  }
  const updatedWallet=qrWalletForUser(user.id);
  return {status:'Completed',transactionId:session.transactionId,balance:Number(updatedWallet?.virtualBalance),consultationReady};
 });
}
async function cancelQrPayment(session,user){
 if(!session||session.patientId!==user.id)fail(404,'Payment session not found.');
 if(storage.mode==='supabase'){
  const result=await storage.rpc('cancel_demo_qr_payment',{p_session_id:session.id,p_patient_id:user.id});
  await reloadQrDatabase();
  if(result?.status==='forbidden'||result?.status==='not_found')fail(404,'Payment session not found.');
  return {status:result?.status||'unknown'};
 }
 return serializedQrOperation(async()=>{
  if(session.status!=='Pending')return {status:session.status};
  session.status='Cancelled';session.updatedAt=new Date().toISOString();
  const intent=db.paymentIntents.find(item=>item.id===session.paymentIntentId);
  const {visit}=qrAppointmentDetails(session);
  if(intent)intent.status='Cancelled';
  if(visit&&visit.status==='Waiting'){visit.status='Cancelled';visit.paymentStatus='Cancelled';}
  await persist();
  return {status:session.status};
 });
}
async function resetQrWallet(userId,balance,admin){
 if(!Number.isFinite(balance)||balance<0||balance>1000000)fail(400,'Enter a demo wallet balance from BDT 0 to BDT 1,000,000.');
 const patient=db.users.find(item=>item.id===userId&&item.role==='patient');
 if(!patient)fail(404,'Patient demo account not found.');
 if(storage.mode==='supabase'){
  const result=await storage.rpc('reset_demo_wallet',{
   p_wallet_id:`wallet:${patient.id}`,p_user_id:patient.id,p_new_balance:balance,
   p_transaction_reference:`MEDQR-RESET-${crypto.randomUUID().replace(/-/g,'').slice(0,20).toUpperCase()}`
  });
  if(!result||result.status)fail(400,'Unable to reset the demo wallet.');
  await reloadQrDatabase();
  return {ok:true,balance:Number(qrWalletForUser(patient.id)?.virtualBalance)};
 }
 return serializedQrOperation(async()=>{
  const wallet=await ensureQrWallet(patient),before=Number(wallet.virtualBalance),now=new Date().toISOString();
  wallet.virtualBalance=balance;wallet.updatedAt=now;
  const reference=`MEDQR-RESET-${crypto.randomUUID().replace(/-/g,'').slice(0,20).toUpperCase()}`;
  db.demoWalletTransactions.push({id:reference,walletId:wallet.id,paymentSessionId:null,appointmentId:null,transactionReference:reference,type:'admin_reset',amount:Math.abs(balance-before),balanceBefore:before,balanceAfter:balance,status:'Completed',createdAt:now});
  await persist();
  return {ok:true,balance:Number(wallet.virtualBalance),adminId:admin.id};
 });
}
function validSlot(date,time,doctorId,ignore,ignorePayment){return validDate(date)&&/^([01]\d|2[0-3]):[0-5]\d$/.test(time||'')&&Date.parse(date+'T'+time+':00+06:00')>Date.now()&&(db.schedules[doctorId]?.[date]||slots).includes(time)&&db.availability[doctorId]!=='Unavailable'&&!db.visits.some(v=>v.uniqueId!==ignore&&v.doctorId===doctorId&&v.date===date&&v.startTime===time&&v.status!=='Cancelled')&&!db.paymentIntents.some(intent=>intent.id!==ignorePayment&&intent.status==='Pending'&&intent.expiresAt>Date.now()&&intent.doctorId===doctorId&&intent.date===date&&intent.startTime===time)}
async function api(req,url){const p=url.pathname.slice(4), m=req.method,b=['POST','PUT','PATCH'].includes(m)?await body(req):{};if(p==='/bkash/callback'&&m==='GET')return handleBkashCallback(url);
if(p==='/auth/login'&&m==='POST'){
 const ident=String(b.identifier||b.username||'').trim().toLowerCase();
 const key=(req.socket?.remoteAddress||'unknown')+'|'+ident,a=attempts.get(key);
 if(a&&a.until>Date.now()&&a.count>=10)fail(429,'Too many attempts; try later');
 const u=storage.mode==='supabase'
  ?await storage.findAuthUserByIdentifier(ident,b.role)
  :db.users.find(x=>[x.username,x.email,x.phone].includes(ident)&&(!b.role||x.role===b.role));
 if(!u||!passwordMatches(b.password,u.password,hash)){
  attempts.set(key,{count:a&&a.until>Date.now()?a.count+1:1,until:Date.now()+60000});
  fail(401,'Invalid login');
 }
 attempts.delete(key);
 return login(u);
}
if(p==='/auth/signup'&&m==='POST'){
 const fullName=typeof b.fullName==='string'?b.fullName.trim():'';
 const email=typeof b.email==='string'?b.email.trim().toLowerCase():'';
 if(!fullName||fullName.length>200||!/^\S+@\S+\.\S+$/.test(email)||email.length>254||typeof b.password!=='string'||b.password.length<8||b.password.length>128)fail(400,'Name, email and password (8 characters) required');
 const profile=profileFields({...b,fullName},'patient'),phone=profile.phone||'';
 if(storage.mode==='supabase'){
  const existing=await storage.findAuthUserByIdentifier(email)
   ||(phone?await storage.findAuthUserByIdentifier(phone):null);
  if(existing)fail(409,'Account exists');
 }else if(db.users.some(u=>u.email===email||u.username===email||(phoneKey(phone)&&phoneKey(u.phone)===phoneKey(phone)))){
  fail(409,'Account exists');
 }
 const user=account(email,'patient',fullName,{
  ...profile,email,phone:phone||null,mrn:'MRN-'+crypto.randomUUID().slice(0,8),password:hash(b.password)
 });
 if(storage.mode==='supabase'){
  const token=crypto.randomBytes(32).toString('hex'),expires=Date.now()+8*3600000,key=hashAuthToken(token);
  await storage.registerPatientAccount({
   ...user,sessionToken:key,sessionExpiresAt:new Date(expires).toISOString()
  });
  return authSessionResponse(user,token,expires,key);
 }
 db.users.push(user);
 await persist();
 return login(user);
}
const authorization=String(req.headers.authorization||'').match(/^Bearer\s+([^\s]+)$/i);
const token=authorization?.[1]||'',tokenHash=storage.mode==='supabase'?hashAuthToken(token):token;
const session=token
 ?storage.mode==='supabase'
  ?await storage.findAuthSession(tokenHash,token)
  :sessions.get(token)
 :null;
const tokenKey=storage.mode==='supabase'?(session?.token||tokenHash):token;
const u=session&&session.expires>Date.now()
 ?storage.mode==='supabase'
  ?await storage.findAuthUserById(session.id)
  :db.users.find(x=>x.id===session.id)
 :null;
if(!u)fail(401,'Please sign in');
if(storage.mode==='supabase'){
 rememberAuthUser(u);
 rememberAuthSession(tokenKey,u.id,session.expires);
}
if(p==='/auth/me'&&m==='GET')return publicUser(u);
const healthTrackerResponse=handleHealthTrackerApi({path:p,method:m,body:b,url,user:u,state:db,fail,persist,enrich});if(healthTrackerResponse!==undefined)return healthTrackerResponse;

if(p==='/qr-payments'&&u.role==='patient'){
 if(m==='POST')return createQrSession(b,u);
 if(m==='GET')return db.paymentSessions.filter(item=>item.patientId===u.id).sort((a,b)=>b.createdAt.localeCompare(a.createdAt)).map(item=>qrSessionView(item));
}
if(p==='/qr-payments/presentation'&&m==='POST'&&u.role==='patient'){
 if(!presentationDemoAllowed(u))fail(403,'Presentation appointments are disabled for this patient account.');
 const doctor=doctors.find(item=>item.id===b.doctorId);
 if(!doctor||!presentationDemoUsers.has(String(doctor.username||'').toLowerCase()))fail(403,'Choose an authorized presentation doctor.');
 const startsAt=Math.ceil((Date.now()+3*60000)/60000)*60000,{date,time:startTime}=dhakaDateAndTime(startsAt);
 return createQrSession({doctorId:doctor.id,date,startTime,presentationDemo:true},u);
}
if(p==='/demo-wallet'&&u.role==='patient'&&m==='GET'){
 const wallet=await ensureQrWallet(u);
 return {balance:Number(wallet.virtualBalance),currency:'BDT',academicDemo:true,redeemable:false};
}
if(p==='/demo-wallet/transactions'&&u.role==='patient'&&m==='GET'){
 const wallet=await ensureQrWallet(u);
 return db.demoWalletTransactions.filter(item=>item.walletId===wallet.id).sort((a,b)=>b.createdAt.localeCompare(a.createdAt)).slice(0,100).map(item=>({
  reference:item.transactionReference,type:item.type,amount:Number(item.amount),
  balanceBefore:Number(item.balanceBefore),balanceAfter:Number(item.balanceAfter),
  status:item.status,createdAt:item.createdAt
 }));
}
if(p==='/admin/demo-wallets/reset'&&m==='POST'){
 if(u.role!=='admin')fail(403,'Administrator access required.');
 return resetQrWallet(String(b.userId||''),Number(b.balance),u);
}
if(p==='/demo-pay/preview'&&m==='GET'){
 if(u.role!=='patient')fail(403,'Sign in with the patient demo account to authorize this payment.');
 if(!demoPaymentEnabled)fail(503,'Medicare academic QR payments are disabled.');
 const qrToken=url.searchParams.get('token')||'';
 const sessionRow=db.paymentSessions.find(item=>sameQrToken(qrToken,item.tokenHash)&&item.patientId===u.id);
 if(!sessionRow)fail(404,'Payment authorization is invalid or belongs to another patient.');
 const current=await expireQrPayment(sessionRow);
 const wallet=await ensureQrWallet(u);
 return {
  sessionId:current.id,merchant:'Medicare Demo Wallet',
  paymentReference:current.paymentReference,amount:Number(current.amount),currency:'BDT',
  balance:Number(wallet.virtualBalance),balanceAfter:Math.max(0,Number(wallet.virtualBalance)-Number(current.amount)),
  status:current.status,expiresAt:new Date(current.expiresAt).toISOString(),
  canPay:current.status==='Pending'&&current.expiresAt>Date.now()&&Number(wallet.virtualBalance)>=Number(current.amount),
  academicDemo:true,redeemable:false
 };
}
if(p==='/demo-pay/confirm'&&m==='POST'){
 if(u.role!=='patient')fail(403,'Only the authorized patient may confirm this demo payment.');
 const sessionRow=db.paymentSessions.find(item=>item.id===String(b.sessionId||''));
 if(!sessionRow)fail(404,'Payment session not found.');
 return confirmQrPayment(sessionRow,u,b.token);
}
const qrPaymentRoute=p.match(/^\/qr-payments\/([^/]+)(?:\/(status|cancel|regenerate|receipt))?$/);
if(qrPaymentRoute&&u.role==='patient'){
 const id=decodeURIComponent(qrPaymentRoute[1]),action=qrPaymentRoute[2]||'status';
 let sessionRow=db.paymentSessions.find(item=>item.id===id&&item.patientId===u.id);
 if(!sessionRow)fail(404,'Payment session not found.');
 if(action==='regenerate'&&m==='POST')return regenerateQrSession(sessionRow,u);
 if(action==='cancel'&&m==='POST')return cancelQrPayment(sessionRow,u);
 if(action==='receipt'&&m==='GET')return qrReceipt(sessionRow,u);
 if(action==='status'&&m==='GET'){
  sessionRow=await expireQrPayment(sessionRow);
  if(sessionRow.status==='Completed'&&!db.consultations.some(item=>item.appointmentId===sessionRow.appointmentId)){
   try{await ensureQrConsultation(sessionRow);}
   catch(error){console.error('Retryable QR consultation-room creation failure:',error.message);}
  }
  return qrSessionView(sessionRow);
 }
}

if(p==='/v4/schedule'&&u.role==='doctor'){
 const date=m==='GET'?url.searchParams.get('date'):b.date;
 if(!validDate(date))fail(400,'Choose date');
 if(m==='GET')return {times:db.schedules[u.doctorId]?.[date]||slots,all:slots};
 if(m==='PUT'){if(!Array.isArray(b.times)||b.times.some(t=>!slots.includes(t)))fail(400,'Invalid times');if(db.visits.some(v=>v.doctorId===u.doctorId&&v.date===date&&!['Cancelled','Completed'].includes(v.status)&&!b.times.includes(v.startTime))||db.paymentIntents.some(x=>x.doctorId===u.doctorId&&x.date===date&&x.status==='Pending'&&x.expiresAt>Date.now()&&!b.times.includes(x.startTime)))fail(409,'Keep existing booked or pending-payment slots');(db.schedules[u.doctorId]||={})[date]=[...new Set(b.times)];persist();return {ok:true}}
}
if(p==='/v4/share'&&u.role==='patient'){if(m==='PUT'){db.sharing[u.id]=b.enabled===true;persist()}return {enabled:!!db.sharing[u.id]}}
if(p==='/v6/register'&&m==='POST'){if(u.role!=='receptionist')fail(403,'Receptionist access required');const name=String(b.fullName||'').trim(),phone=String(b.phone||'').trim(),email=String(b.email||'').trim().toLowerCase();if(!name||name.length>100||!/^01[0-9]{9}$/.test(phone)||!/^\S+@\S+\.\S+$/.test(email)||typeof b.password!=='string'||b.password.length<8||b.password.length>128)fail(400,'Valid name, phone, email and password required');if(db.users.some(x=>x.email===email||x.username===email||phoneKey(x.phone)===phoneKey(phone)))fail(409,'Patient already registered');const patient=account(email,'patient',name,{...profileFields(b,'patient'),email,phone,mrn:'MRN-'+crypto.randomUUID().slice(0,8),password:hash(b.password)});db.users.push(patient);persist();return {id:patient.id,fullName:patient.fullName,mrn:patient.mrn};}
if(p==='/v4/patients'&&u.role==='receptionist'&&m==='GET')return db.users.filter(x=>x.role==='patient').map(({id,username,fullName,phone})=>({id,username,fullName,phone}));
if(p==='/v4/queue'&&u.role==='receptionist'&&m==='POST'){const patient=db.users.find(x=>x.role==='patient'&&x.id===b.patientId),d=doctors.find(x=>x.id===b.doctorId);if(!patient||!d||!slots.includes(b.startTime)||!validSlot(b.date,b.startTime,d.id))fail(400,'Select patient and available slot');const id=crypto.randomUUID();const v={uniqueId:id,name:patient.fullName,patientAccount:patient.username,doctorId:d.id,doctorName:d.full_name,date:b.date,startTime:b.startTime,status:'Waiting',consultationMode:'in-person',paymentStatus:'Unpaid',room_code:'MED-'+id.slice(0,8)};db.visits.push(v);persist();return v;}
if(p.startsWith('/v4/visit/')&&m==='PATCH'){
 const visit=db.visits.find(item=>item.uniqueId===p.split('/')[3]);
 if(visit&&visible(visit,u)&&visit.consultationMode==='telemedicine'&&['start','complete'].includes(b.action))fail(409,'Use the scheduled Medicare consultation controls to start or complete telemedicine.');
}
if(p==='/clinic/visits'&&m==='PUT'&&u.role==='doctor'&&Array.isArray(b)){
 for(const raw of b){
  const visit=db.visits.find(item=>item.uniqueId===raw?.uniqueId);
  if(visit?.doctorId===u.doctorId&&visit.consultationMode==='telemedicine'&&['In-Consultation','Completed'].includes(raw?.status)&&raw.status!==visit.status)fail(409,'Use the scheduled Medicare consultation controls to start or complete telemedicine.');
 }
}
if(p.startsWith('/v4/visit/') ){const v=db.visits.find(x=>x.uniqueId===p.split('/')[3]);if(!v||!visible(v,u))fail(404,'Visit not found');const patient=db.users.find(x=>x.role==='patient'&&x.username===v.patientAccount);if(m==='GET'){return {visit:enrich(v,u),history:u.role==='doctor'&&patient?db.visits.filter(x=>owns(x,patient)&& (x.doctorId===u.doctorId||db.sharing[patient.id])):[],health:u.role==='doctor'&&patient&&db.sharing[patient.id]?db.health[patient.id]||[]:[]}}
 if(m==='PATCH'){if(u.role==='patient')fail(403,'Staff only');if(b.action==='payment'&&u.role==='receptionist'){if(v.consultationMode==='telemedicine'||v.paymentMode==='Demo'||v.paymentMode==='bKash Sandbox')fail(409,'Telemedicine payment must use checkout');const amount=Number(b.amount);if(!Number.isFinite(amount)||amount<0||amount>1000000)fail(400,'Invalid amount');v.invoiceNumber||='INV-'+v.uniqueId;v.amount=amount;v.paymentStatus=b.paid?'Paid':'Unpaid';}else if(b.action==='start'&&['Confirmed','Waiting'].includes(v.status)){if(!verifiedTelemedicinePayment(v))fail(409,'Verified payment is required before starting telemedicine');v.status='In-Consultation';}else if(b.action==='complete'&&u.role==='doctor'&&v.status==='In-Consultation'){v.status='Completed';v.consultationNotes=clean(String(b.notes||'').slice(0,3000));}else if(b.action==='notes'&&u.role==='doctor'){v.consultationNotes=clean(String(b.notes||'').slice(0,3000));}else fail(400,'Invalid action');persist();return v;}}
if(p==='/v4/import'&&u.role==='patient'&&m==='POST'){
 const v=db.visits.find(x=>x.uniqueId===b.visitId&&owns(x,u)),med=v?.prescribedMedicines?.[b.index];
 if(!med||v.prescriptionState==='Draft'||b.confirm!==true)fail(400,'Select a prescription medicine and confirm');
 if(!/^([01]\d|2[0-3]):[0-5]\d$/.test(b.time||'')||!validDate(b.startDate)||!validDate(b.endDate)||b.endDate<b.startDate)fail(400,'Valid schedule required');
 const rows=db.reminders[u.id]||=[];
 if(rows.some(r=>r.sourceVisit===v.uniqueId&&r.sourceIndex===b.index&&r.time===b.time))fail(409,'Already imported');
 rows.push({id:Date.now(),name:med.name,dosage:med.dosage||'Follow prescription',instruction:med.timing||'',time:b.time,startDate:b.startDate,endDate:b.endDate,takenDates:[],lastNotified:'',sourceVisit:v.uniqueId,sourceIndex:b.index});
 persist();
 return {ok:true};
}

if(p==='/auth/logout'&&m==='POST'){
 if(storage.mode==='supabase'){
  await storage.deleteAuthSession(tokenHash,token);
  sessions.delete(tokenHash);sessions.delete(token);db.sessions=Object.fromEntries(sessions);
 }else{
  sessions.delete(token);db.sessions=Object.fromEntries(sessions);await persist();
 }
 return {ok:true};
}
if(p==='/v8/admin'&&u.role!=='admin')fail(403,'Administrator access required');if(p==='/v8/admin'&&u.role==='admin'){if(m==='GET')return {doctors,patients:db.users.filter(x=>x.role==='patient').length,patientAccounts:db.users.filter(x=>x.role==='patient').map(patient=>({id:patient.id,fullName:patient.fullName,username:patient.username,walletBalance:Number(qrWalletForUser(patient.id)?.virtualBalance??5000)})),visits:db.visits.length,collection:db.visits.filter(x=>x.paymentStatus==='Paid').reduce((a,x)=>a+Number(x.amount||0),0)};if(m==='POST'){const name=String(b.name||'').trim(),specialty=String(b.specialty||'').trim(),username=String(b.username||'').trim().toLowerCase(),fee=Number(b.fee);if(!name||!specialty||!username||!Number.isFinite(fee)||fee<0||db.users.some(x=>x.username===username))fail(400,'Invalid doctor');const d={id:crypto.randomUUID(),full_name:name,department_name:specialty,specialty,username,consultationFee:fee};doctors.push(d);db.users.push(account(username,'doctor',name,{doctorId:d.id}));persist();return d;}if(m==='PATCH'){const d=doctors.find(x=>x.id===b.id),fee=Number(b.fee);if(!d||!Number.isFinite(fee)||fee<0)fail(400,'Invalid fee');d.consultationFee=fee;persist();return d;}}
if(p==='/doctors'&&m==='GET')return {doctors:doctors.map(d=>({...d,availability:db.availability[d.id]||'Available'}))};
if(p==='/slots'&&m==='GET'){const id=url.searchParams.get('doctorId'),date=url.searchParams.get('date');if(!doctors.some(d=>d.id===id))fail(400,'Unknown doctor');return {slots:slots.map(time=>({time,available:validSlot(date,time,id)}))};}
if(p==='/profile'&&m==='GET')return publicUser(u);
if(p==='/profile'&&m==='PATCH'){if(b.phone&&db.users.some(x=>x.id!==u.id&&phoneKey(x.phone)===phoneKey(b.phone)))fail(409,'Phone already registered');Object.assign(u,profileFields(b,u.role));persist();return publicUser(u)}
if(p==='/v8/password'&&m==='PUT'){
 if(!passwordMatches(b.current,u.password,hash)||typeof b.next!=='string'||b.next.length<8||b.next.length>128)fail(400,'Check current password and new password length');
 u.password=hash(b.next);
 if(storage.mode==='supabase'){
  await storage.deleteOtherAuthSessions(u.id,tokenKey);
  for(const [key,session] of sessions)if(session.id===u.id&&key!==tokenKey)sessions.delete(key);
 }else{
  for(const [key,session] of sessions)if(session.id===u.id&&key!==token)sessions.delete(key);
 }
 db.sessions=Object.fromEntries(sessions);
 await persist();
 return {ok:true};
}
if(p==='/v8/notices'){const rows=db.notices[u.id]||=[];if(m==='PUT'){rows.forEach(x=>x.read=true);persist()}return rows;}
if(p==='/v8/patient'&&m==='GET'&&u.role==='doctor'){
 const v=db.visits.find(x=>x.uniqueId===url.searchParams.get('visit')&&visible(x,u));
 if(!v)fail(404,'Visit not found');
 const patient=db.users.find(x=>x.role==='patient'&&x.username===v.patientAccount);
 return patient?Object.fromEntries(['id','mrn','fullName','age','gender','bloodGroup','allergies','phone'].map(k=>[k,patient[k]??null])):{};
}
if(p==='/v8/catalog'&&u.role==='doctor'){db.catalogs||={};if(m==='PUT'){if(!b.groups||typeof b.groups!=='object'||JSON.stringify(b.groups).length>50000)fail(400,'Invalid catalog');db.catalogs[u.id]=b.groups;persist()}return db.catalogs[u.id]||{};}
if(p==='/v8/chat'){const v=db.visits.find(x=>x.uniqueId===(m==='GET'?url.searchParams.get('visit'):b.visitId)&&visible(x,u));if(!v||!['doctor','patient'].includes(u.role)||!['Confirmed','In-Consultation'].includes(v.status))fail(403,'Session closed');db.chats||={};const rows=db.chats[v.uniqueId]||=[];if(m==='POST'){const text=String(b.text||'').trim();if(!text||text.length>1000)fail(400,'Enter message');rows.push({text,sender:u.fullName,at:new Date().toISOString()});persist()}return rows;}

if(p==='/consultations/reminders'&&(u.role==='patient'||u.role==='doctor')){
 const current=db.consultationReminderPreferences[u.id]||{enabled:true,reminderMinutes:30};
 if(m==='GET')return current;
 if(m==='PUT'){
  if(typeof b.enabled!=='boolean'||!Number.isInteger(b.reminderMinutes)||b.reminderMinutes<5||b.reminderMinutes>1440)fail(400,'Choose whether reminders are enabled and a lead time from 5 to 1440 minutes');
  db.consultationReminderPreferences[u.id]={enabled:b.enabled,reminderMinutes:b.reminderMinutes,updatedAt:new Date().toISOString()};
  persist();return db.consultationReminderPreferences[u.id];
 }
}
if(p==='/consultations/demo-options'&&m==='GET'&&u.role==='patient'){
 const authorizedDoctors=doctors.filter(doctor=>presentationDemoUsers.has(String(doctor.username||'').toLowerCase()));
 return {enabled:presentationDemoAllowed(u)&&authorizedDoctors.length>0,delayMinutes:3,doctors:authorizedDoctors.map(doctor=>({id:doctor.id,name:doctor.full_name,specialty:doctor.specialty}))};
}
if(p==='/consultations/demo'&&m==='POST'){
 if(u.role!=='patient')fail(403,'Only a patient account may create a presentation appointment');
 if(!presentationDemoAllowed(u))fail(403,'Presentation demo scheduling is disabled for this account');
 const doctor=doctors.find(item=>item.id===b.doctorId);
 if(!doctor||!presentationDemoUsers.has(String(doctor.username||'').toLowerCase()))fail(403,'Choose an authorized presentation demo doctor');
 const existing=db.paymentIntents.find(item=>item.patientId===u.id&&item.doctorId===doctor.id&&item.presentationDemo&&item.status==='Pending'&&item.expiresAt>Date.now());
 if(existing)return {id:existing.id,doctorId:doctor.id,date:existing.date,startTime:existing.startTime,amount:existing.amount,method:existing.method,mode:existing.mode,status:existing.status,presentationDemo:true};
 const startsAt=Math.ceil((Date.now()+3*60000)/60000)*60000,{date,time:startTime}=dhakaDateAndTime(startsAt);
 const intent={id:crypto.randomUUID(),patientId:u.id,doctorId:doctor.id,date,startTime,complaints:'Fictional scheduled Jitsi presentation demonstration',method:'Demo bKash',providerId:'demo-bkash',mode:'demo',amount:Number(doctor.consultationFee),status:'Pending',presentationDemo:true,durationMinutes:30,createdAt:new Date().toISOString(),expiresAt:startsAt};
 if(!Number.isFinite(intent.amount)||intent.amount<=0)fail(409,'Consultation fee is not configured');
 if(!presentationSlotAvailable(intent))fail(409,'The selected demo doctor has an overlapping appointment; choose another doctor');
 db.paymentIntents.push(intent);persist();
 return {id:intent.id,doctorId:doctor.id,date,startTime,amount:intent.amount,method:intent.method,mode:intent.mode,status:intent.status,presentationDemo:true};
}
if(p==='/consultations/upcoming'&&m==='GET'&&(u.role==='patient'||u.role==='doctor')){
 const result=listConsultationsForUser(u,false);if(result.changed)persist();return result.items;
}
if(p==='/consultations/history'&&m==='GET'&&(u.role==='patient'||u.role==='doctor')){
 const result=listConsultationsForUser(u,true);if(result.changed)persist();return result.items;
}
const consultationRoute=p.match(/^\/consultations\/([^/]+)(?:\/(status|join|start|end|cancel|presence|events))?$/);
if(consultationRoute){
 const action=consultationRoute[2],id=decodeURIComponent(consultationRoute[1]);
 const {consultation,visit}=consultationForUser(id,u);
 const now=Date.now(),refreshed=refreshConsultation(consultation,visit,now);
 if(refreshed)persist();
 if(action==='events'&&m==='GET')return db.consultationEvents.filter(event=>event.consultationId===consultation.id).map(event=>({type:event.type,previousScheduledAt:event.previousScheduledAt||null,scheduledAt:event.scheduledAt,createdAt:event.createdAt}));
 if((!action||action==='status')&&m==='GET')return consultationView(consultation,visit,now);
 if(!['patient','doctor'].includes(u.role))fail(403,'Consultation access is limited to its assigned patient and doctor');
 if(!verifiedTelemedicinePayment(visit))fail(409,'Payment must be confirmed before accessing this consultation');
 if(['Cancelled','Completed','Missed'].includes(consultation.status)||visit.status==='Cancelled')fail(409,'This consultation is no longer available');
 const startsAt=Date.parse(consultation.scheduledAt),endsAt=Date.parse(consultation.scheduledEndAt),joinOpensAt=startsAt-earlyJoinMinutes*60000;
 if(action==='start'&&m==='POST'){
  if(u.role!=='doctor')fail(403,'Only the assigned doctor can start this consultation');
  if(consultation.status==='In Progress')return consultationView(consultation,visit,now);
  if(now<joinOpensAt)fail(409,'The consultation can start within '+earlyJoinMinutes+' minutes of its scheduled time');
  if(now>endsAt)fail(409,'The scheduled consultation window has ended');
  consultation.status='In Progress';consultation.startedAt=new Date(now).toISOString();consultation.updatedAt=new Date(now).toISOString();
  visit.status='In-Consultation';recordConsultationEvent(consultation,'Started',u.id);
  notifyConsultation(consultation,'started','The doctor started your Medicare consultation.');
  persist();
  return consultationView(consultation,visit,now);
 }
 if(action==='join'&&m==='POST'){
  if(now<joinOpensAt)fail(409,'The Medicare waiting room is open. Video joining starts '+new Date(joinOpensAt).toISOString());
  if(now>endsAt&&consultation.status!=='In Progress')fail(409,'The scheduled consultation window has ended');
  if(u.role==='doctor'&&consultation.status!=='In Progress'){
   consultation.status='In Progress';consultation.startedAt ||=new Date(now).toISOString();
   consultation.updatedAt=new Date(now).toISOString();visit.status='In-Consultation';
   recordConsultationEvent(consultation,'Started',u.id);
   notifyConsultation(consultation,'started','The doctor started your Medicare consultation.');
  }else if(u.role==='patient'&&['Scheduled','Rescheduled'].includes(consultation.status)){
   consultation.status='Waiting';consultation.updatedAt=new Date(now).toISOString();
   recordConsultationEvent(consultation,'Waiting',u.id);
  }
  persist();
  return {meetingProvider:consultation.meetingProvider,meetingRoomId:consultation.meetingRoomId,meetingURL:consultation.meetingURL,domain:jitsiDomain,role:u.role,status:consultation.status};
 }
 if(action==='presence'&&m==='POST'){
  if(b.event!=='joined')fail(400,'Unsupported meeting presence event');
  if(now<joinOpensAt||now>endsAt&&consultation.status!=='In Progress')fail(409,'Presence can only be recorded during the scheduled consultation window');
  const field=u.role==='doctor'?'doctorJoinedAt':'patientJoinedAt';
  if(!consultation[field]){
   consultation[field]=new Date(now).toISOString();consultation.updatedAt=new Date(now).toISOString();
   if(u.role==='doctor'){
    consultation.status='In Progress';consultation.startedAt ||=consultation[field];visit.status='In-Consultation';
    recordConsultationEvent(consultation,'Doctor Joined',u.id);
   }else{
    if(['Scheduled','Rescheduled'].includes(consultation.status))consultation.status='Waiting';
    recordConsultationEvent(consultation,'Patient Joined',u.id);
   }
   persist();
  }
  return {ok:true,status:consultation.status};
 }
 if(action==='end'&&m==='POST'){
  if(u.role!=='doctor')fail(403,'Only the assigned doctor can complete this consultation');
  if(consultation.status==='Completed')return consultationView(consultation,visit,now);
  if(consultation.status!=='In Progress')fail(409,'Start the consultation before completing it');
  consultation.status='Completed';consultation.endedAt=new Date(now).toISOString();consultation.updatedAt=consultation.endedAt;
  visit.status='Completed';visit.endedAt=consultation.endedAt;
  recordConsultationEvent(consultation,'Completed',u.id);
  notifyConsultation(consultation,'completed','Your Medicare consultation is complete. Any prescription is available in Prescriptions & History.');
  persist();return consultationView(consultation,visit,now);
 }
 if(action==='cancel'&&m==='POST'){
  if(!['Scheduled','Waiting','Rescheduled'].includes(consultation.status))fail(409,'A started consultation cannot be cancelled here');
  consultation.status='Cancelled';consultation.updatedAt=new Date(now).toISOString();visit.status='Cancelled';
  if(visit.paymentMode==='Demo'&&visit.paymentStatus==='Paid'){
   visit.paymentStatus='Demo refunded';
   const intent=db.paymentIntents.find(item=>item.visitId===visit.uniqueId);if(intent)intent.status='Refunded';
  }
  recordConsultationEvent(consultation,'Cancelled',u.id);
  notifyConsultation(consultation,'cancelled-'+now,'Your telemedicine appointment was cancelled.');
  persist();return consultationView(consultation,visit,now);
 }
}
if(p==='/availability'&&m==='PUT'&&u.role==='doctor'){if(!['Available','Unavailable'].includes(b.status))fail(400,'Invalid availability');if(b.status==='Unavailable'&&db.paymentIntents.some(x=>x.doctorId===u.doctorId&&x.status==='Pending'&&x.expiresAt>Date.now()))fail(409,'Pending-payment slots must finish or expire before changing availability');db.availability[u.doctorId]=b.status;persist();return {ok:true}}
if(p==='/overview'&&m==='GET'){const visits=db.visits.filter(v=>visible(v,u)).map(v=>enrich(v,u));return {visits,health:u.role==='patient'?db.health[u.id]||[]:[],reminders:u.role==='patient'?db.reminders[u.id]||[]:[],availability:db.availability[u.doctorId]||'Available'}}
if(p.startsWith('/appointments/')&&m==='PATCH'){
 const v=db.visits.find(item=>item.uniqueId===p.split('/')[2]);
 if(!v||!visible(v,u))fail(404,'Appointment not found');
 if(!['Waiting','Confirmed'].includes(v.status))fail(409,'Appointment cannot be changed');
 const consultation=db.consultations.find(item=>item.appointmentId===v.uniqueId);
 if(b.action==='cancel'){
  v.status='Cancelled';
  if(v.paymentMode==='Demo'&&v.paymentStatus==='Paid'){
   v.paymentStatus='Demo refunded';
   const intent=db.paymentIntents.find(item=>item.visitId===v.uniqueId);
   if(intent)intent.status='Refunded';
  }
  if(consultation){
   consultation.status='Cancelled';consultation.updatedAt=new Date().toISOString();
   recordConsultationEvent(consultation,'Cancelled',u.id);
   notifyConsultation(consultation,'cancelled-'+Date.now(),'Your telemedicine appointment was cancelled.');
  }
 }else if(b.action==='confirm'&&u.role!=='patient'){
  if(!verifiedTelemedicinePayment(v))fail(409,'Verified payment is required before confirming telemedicine');
  v.status='Confirmed';
 }else if(b.action==='reschedule'&&u.role==='patient'){
  if(!slots.includes(b.startTime)||!validSlot(b.date,b.startTime,v.doctorId,v.uniqueId))fail(400,'Invalid or unavailable slot');
  const previousScheduledAt=consultation?.scheduledAt||null;
  v.date=b.date;v.startTime=b.startTime;v.status='Waiting';
  if(consultation){
   const startsAt=appointmentInstant(v.date,v.startTime);
   consultation.scheduledAt=new Date(startsAt).toISOString();
   consultation.scheduledEndAt=new Date(startsAt+consultation.durationMinutes*60000).toISOString();
   rotateConsultationRoom(consultation);consultation.status='Rescheduled';
   recordConsultationEvent(consultation,'Rescheduled',u.id,previousScheduledAt);
   notifyConsultation(consultation,'rescheduled-'+Date.now(),'Your telemedicine appointment was rescheduled. A new Medicare room is ready.');
  }
 }else fail(400,'Invalid action');
 notify(v,'Appointment '+b.action);persist();return v;
}

if(p==='/clinic/visits'){if(m==='GET')return db.visits.filter(v=>visible(v,u)).map(v=>enrich(v,u));if(m==='PUT'){if(!Array.isArray(b))fail(400,'Expected visit list');for(const raw of b){if(!raw?.uniqueId)continue;if(!raw||typeof raw!=='object')continue;const v=clean(raw),old=db.visits.find(x=>x.uniqueId===v.uniqueId);if(old){if(!visible(old,u)||u.role==='patient')continue;if(u.role==='doctor'){if(v.prescribedMedicines!==undefined&&(!Array.isArray(v.prescribedMedicines)||v.prescribedMedicines.length>100||v.prescribedMedicines.some(x=>!x||typeof x.name!=='string'||['dosage','timing','duration'].some(k=>x[k]!==undefined&&typeof x[k]!=='string'))))fail(400,'Invalid prescription medicines');for(const k of ['diagnosis','tests','advices','prescriptionComplaints'])if(v[k]!==undefined&&(!Array.isArray(v[k])||v[k].some(x=>typeof x!=='string')))fail(400,'Invalid clinical list');if(v.prescriptionState!==undefined&&!['Draft','Final'].includes(v.prescriptionState))fail(400,'Invalid prescription state');if(v.status!==undefined&&!['Waiting','Confirmed','In-Consultation','Completed','Cancelled'].includes(v.status))fail(400,'Invalid visit status');if(['Confirmed','In-Consultation','Completed'].includes(v.status)&&!verifiedTelemedicinePayment(old))fail(409,'Verified payment is required before confirming or starting telemedicine');for(const k of ['status','medicalHistory','prescribedMedicines','prescriptionComplaints','diagnosis','tests','advices','followup','prescriptionDate','prescriptionState'])if(k in v)old[k]=v[k];old.prescribedBy=doctors.find(d=>d.id===u.doctorId)?.full_name;if(v.prescriptionState!=='Draft'&&Array.isArray(v.prescribedMedicines))notify(old,'Prescription record updated');}else{if(v.status!==undefined&&!['Waiting','Confirmed','In-Consultation','Completed','Cancelled'].includes(v.status))fail(400,'Invalid status');if(v.status!==undefined)old.status=v.status;}}else if(u.role==='receptionist'&&doctors.some(d=>d.id===v.doctorId)){if(u.role==='patient'&&(v.consultationMode==='telemedicine'||v.consultation_mode==='telemedicine'))fail(400,'Use telemedicine checkout');for(const k of Object.keys(v))if(!['uniqueId','name','phone','doctorId','doctorName','department','date','startTime','consultationMode','complaints'].includes(k))delete v[k];if(!validSlot(v.date,v.startTime,v.doctorId))fail(400,'Invalid slot');v.status='Waiting';v.paymentStatus='Unpaid';if(u.role==='patient')v.patientAccount=u.username;else{const owner=db.users.find(x=>x.role==='patient'&&x.phone&&String(x.phone).replace(/\D/g,'').replace(/^880/,'0')===String(raw.phone).replace(/\D/g,'').replace(/^880/,'0'));v.patientAccount=owner?.username||''}db.visits.push(v)}}persist();return {ok:true}}}
function paymentMethods(){
 return bkash.enabled
  ?[{id:'bKash',label:'bKash Tokenized Checkout (official sandbox)',mode:'sandbox'},{id:'Demo Nagad',label:'Nagad (local demo only)',mode:'demo'}]
  :[{id:'Demo bKash',label:'bKash (local demo only)',mode:'demo'},{id:'Demo Nagad',label:'Nagad (local demo only)',mode:'demo'}];
}
function paymentOptions(){return {mode:bkash.enabled?'bkash-sandbox':'demo',methods:paymentMethods()};}
const paymentCreations=new Map(),callbackJobs=new Map();
async function makePayment(body,patient){
 const doctor=doctors.find(item=>item.id===body.doctorId);
 const method=paymentMethods().find(item=>item.id===body.method)
  ||(body.method==='Demo bKash'?{id:'Demo bKash',mode:'demo'}:null);
 if(!doctor||!slots.includes(body.startTime)||!validDate(body.date))fail(409,'Slot unavailable');
 if(!method)fail(400,'Choose an available wallet checkout method');
 const adapter=method.mode==='demo'?getPaymentAdapter(method.id):null;
 const now=Date.now();
 for(const intent of db.paymentIntents){
  if(intent.doctorId!==doctor.id||intent.date!==body.date||intent.startTime!==body.startTime||intent.status!=='Pending')continue;
  if(intent.expiresAt<=now){intent.status='Expired';persist();continue;}
  if(intent.patientId!==patient.id)fail(409,'Another checkout is pending for this slot');
  if(intent.method!==method.id||intent.mode!==method.mode)fail(409,'A different checkout is pending for this slot; cancel it before choosing another method');
  if(intent.mode==='sandbox'&&!intent.checkoutURL){const creating=paymentCreations.get(intent.id);if(creating)await creating;}
  return intent;
 }
 if(!validSlot(body.date,body.startTime,doctor.id))fail(409,'Slot unavailable');
 const amount=Number(doctor.consultationFee);
 if(!Number.isFinite(amount)||amount<=0)fail(409,'Consultation fee is not configured');
 const id=crypto.randomUUID();
 const intent={id,patientId:patient.id,doctorId:doctor.id,date:body.date,startTime:body.startTime,complaints:clean(String(body.complaints||'').slice(0,500)),method:method.id,providerId:method.mode==='sandbox'?'bkash':adapter.id,mode:method.mode,amount,status:'Pending',createdAt:new Date().toISOString(),expiresAt:now+(method.mode==='sandbox'?24:10)*60*60*1000};
 if(method.mode==='sandbox')intent.invoiceNumber='MED-'+id;
 db.paymentIntents.push(intent);
 persist();
 if(method.mode==='sandbox'){
  const creating=bkash.createPayment(intent).then(result=>{intent.providerPaymentId=result.paymentId;intent.checkoutURL=result.checkoutURL;persist();}).catch(error=>{intent.status='Failed';intent.failureReason='bKash checkout creation failed';persist();throw error;}).finally(()=>paymentCreations.delete(intent.id));
  paymentCreations.set(intent.id,creating);
  try{await creating;}catch(error){fail(502,error.message);}
 }
 return intent;
}
function createDemoVerificationCode(intent){
 if(intent.method!=='Demo bKash'||intent.mode!=='demo'||intent.status!=='Pending')fail(409,'No pending bKash academic demo payment exists');
 const verificationCode=String(crypto.randomInt(100000,1000000));
 demoPaymentChallenges.set(intent.id,{hash:crypto.createHash('sha256').update(verificationCode).digest('hex'),expiresAt:Date.now()+5*60*1000,attempts:0});
 return {walletIdentifier:'MEDICARE-DEMO-WALLET-001',verificationCode,expiresInSeconds:300};
}
function verifyDemoVerificationCode(intent,submittedCode){
 if(intent.method!=='Demo bKash'||intent.mode!=='demo'||intent.status!=='Pending')fail(409,'No pending bKash academic demo payment exists');
 const challenge=demoPaymentChallenges.get(intent.id);
 if(!challenge)fail(409,'Start the academic demo payment to generate a verification code');
 if(challenge.expiresAt<=Date.now()){demoPaymentChallenges.delete(intent.id);fail(409,'The academic demo code expired; generate a new one');}
 if(challenge.attempts>=5)fail(429,'Too many incorrect demo codes; generate a new code');
 challenge.attempts++;
 if(typeof submittedCode!=='string'||!/^\d{6}$/.test(submittedCode))fail(400,'Enter the six-digit displayed demo code');
 const submittedHash=crypto.createHash('sha256').update(submittedCode).digest('hex');
 if(!crypto.timingSafeEqual(Buffer.from(challenge.hash),Buffer.from(submittedHash)))fail(400,'The demo code does not match');
 demoPaymentChallenges.delete(intent.id);
 return true;
}
function finishDemoPayment(intent,outcome,patient,demoCodeVerified=false){
 if(intent.status==='Paid')return db.visits.find(visit=>visit.uniqueId===intent.visitId);
 if(intent.method==='Demo bKash'&&outcome==='success'&&!demoCodeVerified)fail(409,'Verify the displayed academic demo code before confirming payment');
 if(intent.mode!=='demo'||intent.status!=='Pending')fail(409,'Payment is not an open local demo checkout');
 if(outcome!=='success')demoPaymentChallenges.delete(intent.id);
 if(intent.expiresAt<=Date.now()){intent.status='Expired';persist();fail(409,'Checkout expired');}
 if(!['success','failure','cancel'].includes(outcome))fail(400,'Invalid demo result');
 if(outcome!=='success'){
  intent.status=outcome==='cancel'?'Cancelled':'Failed';
  persist();
  if(outcome==='failure')fail(402,'Demo payment declined; no appointment created');
  return intent;
 }
 const doctor=doctors.find(item=>item.id===intent.doctorId),adapter=getPaymentAdapter(intent.method);
 if(!doctor||!adapter||intent.providerId!==adapter.id)fail(409,'Payment provider unavailable');
 const slotAvailable=intent.presentationDemo?presentationSlotAvailable(intent):validSlot(intent.date,intent.startTime,doctor.id,undefined,intent.id);
 if(!slotAvailable){intent.status='Failed';persist();fail(409,'Slot no longer available; no payment recorded');}
 const id=crypto.randomUUID(),transactionId=adapter.createTransactionReference();
 const visit={uniqueId:id,name:clean(patient.fullName),patientAccount:patient.username,doctorId:doctor.id,doctorName:doctor.full_name,department:doctor.specialty,date:intent.date,startTime:intent.startTime,status:'Confirmed',consultationMode:'telemedicine',room_code:'MED-'+id.slice(0,8),complaints:intent.complaints,amount:intent.amount,paymentStatus:'Paid',paymentMode:'Demo',paymentMethod:adapter.method,transactionId,paidAt:new Date().toISOString()};
 intent.status='Paid';
 intent.visitId=id;
 intent.transactionId=transactionId;
 intent.paidAt=visit.paidAt;
 db.visits.push(visit);
 ensureConsultationForVisit(visit);
 persist();
 return visit;
}
function settleVerifiedBkashPayment(intent,record){
 if(!isVerifiedBkashPayment(intent,record))fail(409,'bKash transaction verification failed');
 if(intent.status==='Paid')return db.visits.find(visit=>visit.uniqueId===intent.visitId);
 if(db.paymentIntents.some(item=>item.id!==intent.id&&item.transactionId===record.trxId))fail(409,'Duplicate bKash transaction reference');
 const patient=db.users.find(item=>item.id===intent.patientId),doctor=doctors.find(item=>item.id===intent.doctorId);
 if(!patient||!doctor)fail(409,'Payment owner or doctor not found');
 if(!validSlot(intent.date,intent.startTime,doctor.id,undefined,intent.id)){
  intent.status='PaidUnbooked';intent.transactionId=record.trxId;intent.providerStatus=record.transactionStatus;persist();
  return null;
 }
 const id=crypto.randomUUID(),visit={uniqueId:id,name:clean(patient.fullName),patientAccount:patient.username,doctorId:doctor.id,doctorName:doctor.full_name,department:doctor.specialty,date:intent.date,startTime:intent.startTime,status:'Confirmed',consultationMode:'telemedicine',room_code:'MED-'+id.slice(0,8),complaints:intent.complaints,amount:intent.amount,paymentStatus:'Paid',paymentMode:'bKash Sandbox',paymentMethod:'bKash',transactionId:record.trxId,providerPaymentId:intent.providerPaymentId,paidAt:record.paymentExecuteTime||new Date().toISOString()};
 intent.status='Paid';intent.visitId=id;intent.transactionId=record.trxId;intent.paidAt=visit.paidAt;intent.providerStatus=record.transactionStatus;
 db.visits.push(visit);ensureConsultationForVisit(visit);persist();
 return visit;
}
async function handleBkashCallback(url){
 const intent=db.paymentIntents.find(item=>item.id===url.searchParams.get('reference')&&item.providerId==='bkash');
 if(!intent||!intent.providerPaymentId||![intent.providerPaymentId].includes(url.searchParams.get('paymentID')||url.searchParams.get('paymentId')))return {status:'error',paymentId:''};
 const existing=callbackJobs.get(intent.id);
 if(existing)return existing;
 const job=(async()=>{
  if(intent.status==='Paid')return {status:'paid',paymentId:intent.id};
  if(intent.status==='PaidUnbooked')return {status:'review',paymentId:intent.id};
  const callbackStatus=url.searchParams.get('status');
  if(!['success','failure','cancel'].includes(callbackStatus))return {status:'pending',paymentId:intent.id};
  if(intent.expiresAt<=Date.now()&&callbackStatus!=='success'){intent.status='Expired';persist();return {status:'expired',paymentId:intent.id};}
  if(callbackStatus==='success'){
   try{await bkash.executePayment(intent.providerPaymentId);}catch{/* Query Payment below is the documented fallback for an uncertain execute result. */}
  }
  let record;
  try{record=await bkash.queryPayment(intent.providerPaymentId);}catch{return {status:'pending',paymentId:intent.id};}
  if(!matchesBkashPayment(intent,record))return {status:'pending',paymentId:intent.id};
  if(record.transactionStatus==='Completed'){
   try{
    const visit=settleVerifiedBkashPayment(intent,record);
    return {status:visit?'paid':'review',paymentId:intent.id};
   }catch{
    if(typeof record.trxId==='string'&&record.trxId){intent.status='PaidUnbooked';intent.transactionId=record.trxId;intent.paidAt=record.paymentExecuteTime||new Date().toISOString();intent.providerStatus=record.transactionStatus;persist();}
    return {status:'review',paymentId:intent.id};
   }
  }
  if(callbackStatus!=='success'&&record.transactionStatus==='Initiated'&&record.verificationStatus==='Incomplete'){
   intent.status=callbackStatus==='cancel'?'Cancelled':'Failed';intent.providerStatus=record.transactionStatus;persist();
   return {status:intent.status.toLowerCase(),paymentId:intent.id};
  }
  return {status:'pending',paymentId:intent.id};
 })();
 callbackJobs.set(intent.id,job);
 try{return await job;}finally{callbackJobs.delete(intent.id);}
}
if(p==='/v7/payment-options'&&u.role==='patient'&&m==='GET')return paymentOptions();
if(p==='/v7/payments'&&u.role==='patient'){if(m==='POST')return makePayment(b,u);if(m==='GET'){const list=db.paymentIntents.filter(x=>x.patientId===u.id);for(const x of list)if(x.status==='Pending'&&x.expiresAt<=Date.now())x.status='Expired';persist();return list;}}
if(p.startsWith('/v7/payments/')&&u.role==='patient'&&m==='POST'&&p.endsWith('/demo-code')){const intent=db.paymentIntents.find(x=>x.id===decodeURIComponent(p.split('/')[3])&&x.patientId===u.id);if(!intent)fail(404,'Payment not found');return createDemoVerificationCode(intent);}
if(p.startsWith('/v7/payments/')&&u.role==='patient'&&m==='POST'&&p.endsWith('/demo-verify')){const intent=db.paymentIntents.find(x=>x.id===decodeURIComponent(p.split('/')[3])&&x.patientId===u.id);if(!intent)fail(404,'Payment not found');if(intent.status==='Paid')return db.visits.find(visit=>visit.uniqueId===intent.visitId);verifyDemoVerificationCode(intent,b.code);return finishDemoPayment(intent,'success',u,true);}
if(p.startsWith('/v7/payments/')&&u.role==='patient'&&m==='POST'){const intent=db.paymentIntents.find(x=>x.id===p.split('/')[3]&&x.patientId===u.id);if(!intent)fail(404,'Payment not found');return finishDemoPayment(intent,b.outcome,u);}
if(p.startsWith('/v7/payments/')&&u.role==='patient'&&m==='GET'&&p.endsWith('/receipt')){const intent=db.paymentIntents.find(x=>x.id===p.split('/')[3]&&x.patientId===u.id);if(!intent)fail(404,'Payment not found');if(!['Paid','PaidUnbooked'].includes(intent.status)||!intent.transactionId)fail(409,'Receipt is available only after payment verification');return {receiptNumber:intent.transactionId,patientName:u.fullName,method:intent.method,amount:intent.amount,currency:'BDT',date:intent.date,startTime:intent.startTime,transactionId:intent.transactionId,paidAt:intent.paidAt||intent.createdAt,status:intent.status==='Paid'?'Paid':'Paid - appointment review required',mode:intent.mode,verificationLabel:intent.mode==='demo'?'Simulated demo payment; not verified by bKash':'Verified by bKash sandbox',doctorName:doctors.find(item=>item.id===intent.doctorId)?.full_name||'Medicare provider'};}
if(p==='/v5/checkout'&&u.role==='patient'){return finishDemoPayment(await makePayment(b,u),b.outcome,u);}
if(p==='/v6/session'&&m==='GET'){const v=db.visits.find(v=>v.room_code===url.searchParams.get('room')&&visible(v,u)&&['patient','doctor'].includes(u.role)&&v.consultationMode==='telemedicine');if(!v)fail(404,'Session not found');if(!['Confirmed','In-Consultation'].includes(v.status))fail(409,'Session is not open');if(!v.demoVideoRoom){v.demoVideoRoom='MedicareClassroom-'+crypto.randomUUID();persist()}return {room:v.room_code,doctorName:v.doctorName,status:v.status,visitId:v.uniqueId,demoVideoRoom:v.demoVideoRoom};}
if(p==='/appointments'&&m==='POST'&&u.role==='patient'){if(b.consultationMode==='telemedicine'||b.consultation_mode==='telemedicine')fail(400,'Use telemedicine checkout');const d=doctors.find(x=>x.id===b.doctorId);if(!d||!slots.includes(b.startTime)||!validSlot(b.date,b.startTime,d.id))fail(400,'Doctor, date and time required');const id=crypto.randomUUID(),room='MED-'+id.slice(0,8);db.visits.push({startTime:b.startTime,consultationMode:'in-person',department:d.specialty,amount:undefined,paymentStatus:'Unpaid',paymentMode:undefined,transactionId:undefined,paymentMethod:undefined,name:clean(u.fullName),complaints:clean(b.symptoms||b.complaints||''),uniqueId:id,patientAccount:u.username,doctorId:d.id,doctorName:d.full_name,status:'Waiting',date:b.date,room_code:room});persist();return {tokenCode:id,telemedicine:{room_code:room}}}
if(p===`/patients/${u.id}/portal`&&u.role==='patient'){return {profile:{full_name:u.fullName,mrn:u.mrn,email:u.email,phone:u.phone},appointments:db.visits.filter(v=>owns(v,u)).map(v=>({...enrich(v,u),scheduled_date:v.date,doctor_name:v.doctorName,consultation_mode:v.consultationMode}))}}
if(u.role!=='patient')fail(403,'Patient access required');
if(p==='/health/trends'&&m==='GET'){const days=Number(url.searchParams.get('days')||7);if(![1,7,30].includes(days))fail(400,'Choose 1, 7 or 30 days');return (db.health[u.id]||[]).filter(r=>Date.parse(r.measured_at)>=Date.now()-days*86400000);}
if(p==='/reminders'){if(m==='GET')return db.reminders[u.id]||[];if(m==='PUT'&&Array.isArray(b)){if(b.length>1000||!b.every(validReminder))fail(400,'Invalid reminder');db.reminders[u.id]=b;persist();return {ok:true}}}
if(/^\/health\/records(?:\/[^/]+)?$/.test(p)){const rows=db.health[u.id]||=([]);const id=p.split('/')[3];if(m==='GET'){if(!id)return rows;const record=rows.find(r=>r.id===id);if(!record)fail(404,'Record not found');return record;}if((m==='PUT'||m==='DELETE')&&!id)fail(400,'Record ID required');if(m==='POST'&&id)fail(400,'Use the records collection');if(m==='POST'||m==='PUT'){const keys=['systolic_bp','diastolic_bp','glucose_mgdl','pulse_bpm','weight_kg','height_cm','temperature_c','spo2_pct'];const v={id:id||crypto.randomUUID(),measured_at:b.measured_at||new Date().toISOString(),context:String(b.context||'Not specified'),notes:String(b.notes||'').slice(0,500),bp_arm:['Left','Right','Not specified'].includes(b.bp_arm)?b.bp_arm:'Not specified',bp_position:['Seated','Standing','Lying','Not specified'].includes(b.bp_position)?b.bp_position:'Not specified',bp_device:['Upper-arm cuff','Wrist cuff','Manual cuff','Not specified'].includes(b.bp_device)?b.bp_device:'Not specified'};if(!Number.isFinite(Date.parse(v.measured_at))||Date.parse(v.measured_at)>Date.now()+60000)fail(400,'Invalid date');for(const k of keys){v[k]=b[k]==null||b[k]===''?null:Number(b[k]);if(v[k]!==null&&(!Number.isFinite(v[k])||v[k]<=0))fail(400,'Invalid measurement')}if((v.systolic_bp===null)!==(v.diastolic_bp===null)||(v.systolic_bp!==null&&v.systolic_bp<=v.diastolic_bp))fail(400,'Enter both BP values; systolic must exceed diastolic');if(v.spo2_pct!==null&&v.spo2_pct>100)fail(400,'Oxygen saturation cannot exceed 100');const bounds={systolic_bp:[1,400],diastolic_bp:[1,400],glucose_mgdl:[1,2000],pulse_bpm:[1,400],weight_kg:[0.1,1000],height_cm:[1,300],temperature_c:[20,50],spo2_pct:[1,100]};for(const k of keys)if(v[k]!==null&&(v[k]<bounds[k][0]||v[k]>bounds[k][1]))fail(400,'Measurement outside supported input range: '+k);if(!keys.some(k=>v[k]!==null))fail(400,'Enter a measurement');if(m==='PUT'){const i=rows.findIndex(r=>r.id===id);if(i<0)fail(404,'Record not found');rows[i]=v}else rows.unshift(v);persist();return v}if(m==='DELETE'){const i=rows.findIndex(r=>r.id===id);if(i<0)fail(404,'Record not found');rows.splice(i,1);persist();return {ok:true}}}
fail(404,'Endpoint not found')}
async function apiWithPersistence(req,url){let result,error;try{result=await api(req,url)}catch(e){error=e}try{await flushPersistence()}catch(e){error=e}if(error)throw error;return result}
const mime={'.svg':'image/svg+xml','.png':'image/png','.json':'application/json','.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8'};
function startupDiagnostic(error){
 const source=error?.databaseDiagnostic||{};
 const categories=new Set(['configuration','network','timeout','schema','permissions','http','rpc','invalid_response','initialization']);
 const diagnostic={
  stage:initializationStage,
  category:categories.has(source.category)?source.category:
   error===storageConfigurationError?'configuration':'initialization'
 };
 if(typeof source.operation==='string'&&/^(GET|POST|PUT|PATCH|DELETE|RPC)$/.test(source.operation))diagnostic.operation=source.operation;
 if(typeof source.table==='string'&&/^[a-z][a-z0-9_]*$/i.test(source.table))diagnostic.table=source.table;
 if(Number.isInteger(source.httpStatus)&&source.httpStatus>=100&&source.httpStatus<=599)diagnostic.httpStatus=source.httpStatus;
 if(typeof source.code==='string'&&/^[A-Z0-9_]+$/.test(source.code))diagnostic.code=source.code;
 if(Number.isSafeInteger(source.durationMs)&&source.durationMs>=0)diagnostic.durationMs=source.durationMs;
 if(Number.isSafeInteger(source.attempts)&&source.attempts>0)diagnostic.requestAttempts=source.attempts;
 if(source.retryable===true)diagnostic.retryable=true;
 if(error===storageConfigurationError){
  const message=String(error?.message||'');
  diagnostic.reason=message.includes('requires SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY')
   ?'missing_supabase_credentials'
   :message.includes('SUPABASE_URL must')
    ?'invalid_supabase_url'
    :message.includes('DATABASE_PROVIDER must')
     ?'invalid_database_provider'
     :message.includes('requires DATABASE_PROVIDER=supabase')
      ?'vercel_requires_supabase'
      :'storage_configuration_error';
 }
 return diagnostic;
}
async function handleHealthz(req,res){
 res.setHeader('Cache-Control','no-store');
 res.setHeader('Content-Type','application/json; charset=utf-8');
 if(req.method!=='GET'){
  res.statusCode=405;
  return res.end(JSON.stringify({status:'method_not_allowed'}));
 }
 let connectivity=storage?'unknown':'unavailable',probeError=null;
 if(storage?.mode==='local')connectivity='local';
 else if(storage){
  try{await storage.healthCheck();connectivity='connected';}
  catch(error){connectivity='failed';probeError=error;}
 }
 const diagnostic=databaseStartupError?startupDiagnostic(databaseStartupError):null;
 const initialized=initializationStatus==='ready';
 const healthy=initialized&&(connectivity==='connected'||connectivity==='local');
 const schema=initialized?'ready':diagnostic?.category==='schema'?'incomplete':'unknown';
 res.statusCode=healthy?200:503;
 return res.end(JSON.stringify({
  status:healthy?'ok':'degraded',
  initialization:{
   status:initializationStatus,stage:initializationStage,attempt:initializationAttempt,
   ...(databaseStartupError?.databaseDiagnostic?.retryable===true
    ?{retryInMs:Math.max(0,nextInitializationRetryAt-Date.now())}:{}),
   ...(diagnostic?{diagnostic}:{})
  },
  database:{
   provider:storage?.mode||'unconfigured',
   connectivity,
   schema,
   ...(!storageConfigurationError&&probeError?{diagnostic:startupDiagnostic(probeError)}:{})
  }
 }));
}
if(process.env.VERCEL!=='1'){
 const consultationScheduler=setInterval(()=>{
  if(!db)return;
  let changed=false;
  for(const consultation of db.consultations){
   const visit=db.visits.find(item=>item.uniqueId===consultation.appointmentId);
   if(visit)changed=refreshConsultation(consultation,visit)||changed;
  }
  if(changed)persist().catch(error=>console.error('Consultation reminder persistence failed:',error.message));
 },30000);
 consultationScheduler.unref();
}
const server=http.createServer(async(req,res)=>{res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('Referrer-Policy','no-referrer');res.setHeader('Content-Security-Policy',`frame-src 'self' https://${jitsiDomain};`);res.setHeader('Permissions-Policy',`camera=(self "https://${jitsiDomain}"), microphone=(self "https://${jitsiDomain}"), display-capture=(self "https://${jitsiDomain}")`);try{const url=new URL(req.url,'http://localhost');if(url.pathname==='/api/healthz')return await handleHealthz(req,res);if(url.pathname==='/api/bkash/callback'){if(req.method!=='GET')fail(405,'Method not allowed');const result=await apiWithPersistence(req,url),target='/telemedicine/patient.html?paymentStatus='+encodeURIComponent(result.status)+'&paymentId='+encodeURIComponent(result.paymentId||'');res.writeHead(303,{'Location':target,'Cache-Control':'no-store'});return res.end()}if(url.pathname.startsWith('/api/')){const out=await apiWithPersistence(req,url);res.writeHead(200,{'Content-Type':'application/json','Cache-Control':'no-store'});return res.end(JSON.stringify(out))}const target=path.resolve(root,'.'+decodeURIComponent(url.pathname==='/'?'/index.html':url.pathname));if(!target.startsWith(root+path.sep)||!fs.existsSync(target)||!fs.statSync(target).isFile())fail(404,'Not found');res.writeHead(200,{'Content-Type':mime[path.extname(target)]||'application/octet-stream'});fs.createReadStream(target).pipe(res)}catch(e){res.writeHead(e.status||500,{'Content-Type':'application/json'});res.end(JSON.stringify({error:e.status?e.message:'Server error',message:e.status?e.message:'Server error'}))}});
const port=Number(process.env.PORT||8000);
if(!Number.isInteger(port)||port<1||port>65535)throw new Error('PORT must be an integer between 1 and 65535.');
if(!host||host.includes('/')||host.includes(' '))throw new Error('HOST must be a hostname or bind address.');
function startDatabaseInitialization(){
 if(databaseReadyPromise)return databaseReadyPromise;
 initializationAttempt+=1;
 initializationStatus='initializing';
 initializationStage='configure_storage';
 databaseStartupError=null;
 if(initializationAttempt>1){
  saveQueue=Promise.resolve();
  saveFailure=null;
 }
 const startedAt=Date.now();
 databaseReadyPromise=(async()=>{
  try{
   await initializeDatabase();
   initializationStatus='ready';
   initializationStage='ready';
   nextInitializationRetryAt=0;
   console.info(JSON.stringify({
    event:'medicare_database_startup_ready',
    attempt:initializationAttempt,
    durationMs:Date.now()-startedAt
   }));
   return true;
  }catch(error){
   databaseStartupError=error;
   initializationStatus='failed';
   const diagnostic={
    ...startupDiagnostic(error),
    attempt:initializationAttempt,
    durationMs:Date.now()-startedAt
   };
   console.error(JSON.stringify({event:'medicare_database_startup_failed',...diagnostic}));
   const retryable=error?.databaseDiagnostic?.retryable===true;
   const backoffMs=Math.min(30000,1000*2**Math.min(initializationAttempt-1,5));
   nextInitializationRetryAt=retryable?Date.now()+backoffMs:Number.POSITIVE_INFINITY;
   return false;
  }
 })().finally(()=>{databaseReadyPromise=null;});
 return databaseReadyPromise;
}
async function ensureDatabaseInitialized(){
 if(initializationStatus==='ready')return true;
 if(databaseReadyPromise)return databaseReadyPromise;
 if(Date.now()<nextInitializationRetryAt)return false;
 return startDatabaseInitialization();
}
if(process.env.VERCEL==='1'){
 module.exports=async function vercelHandler(req,res){
  let requestPath='';
  try{requestPath=new URL(req.url||'/',`https://${req.headers.host||'localhost'}`).pathname;}
  catch{}
  if(requestPath==='/api/healthz')return server.emit('request',req,res);
  const ready=await ensureDatabaseInitialized();
  if(!ready){
   res.statusCode=503;
   res.setHeader('Content-Type','application/json; charset=utf-8');
   res.setHeader('Cache-Control','no-store');
   if(Number.isFinite(nextInitializationRetryAt)){
    res.setHeader('Retry-After',String(Math.max(1,Math.ceil((nextInitializationRetryAt-Date.now())/1000))));
   }
   return res.end(JSON.stringify({error:'Database startup failed'}));
  }
  return server.emit('request',req,res);
 };
}else{
 const databaseReady=startDatabaseInitialization();
 databaseReady.then(()=>{
  if(initializationStatus!=='ready'){process.exitCode=1;return;}
  server.listen(port,host,()=>{
   console.log(`Medicare listening on http://${host}:${port}`);
   if(demoPaymentEnabled){
    try{console.log(`QR payment URL base: ${qrBaseUrl()}`);}
    catch(error){console.warn(`QR payment URL unavailable: ${error.message}`);}
   }
  });
 });
}
