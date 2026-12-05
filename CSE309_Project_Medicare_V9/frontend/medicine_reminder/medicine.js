
if (CityCareAPI.getUser()?.role !== 'patient') { location.replace('/login.html'); throw Error('Patient login required'); }
function reminderRequest(method,data){return CityCareAPI.apiFetch('/reminders',{method,...(data===undefined?{}:{body:JSON.stringify(data)})});}
let medicines=[],selectedDay='',storageReady=false,calendarView='week',calendarCursor=new Date();
const $ = id => document.getElementById(id);

const form = $("medicineForm");

/* Local Date */

function today() {
    const now = new Date();

    return `${now.getFullYear()}-${
        String(now.getMonth() + 1).padStart(2, "0")
    }-${String(now.getDate()).padStart(2, "0")}`;
}

/* Current Time */

function currentTime() {
    const now = new Date();

    return `${String(now.getHours()).padStart(2, "0")}:${
        String(now.getMinutes()).padStart(2, "0")
    }`;
}

/* Format Time */

function formatTime(time) {
    const [hour, minute] = time.split(":").map(Number);

    return `${hour % 12 || 12}:${
        String(minute).padStart(2, "0")
    } ${hour >= 12 ? "PM" : "AM"}`;
}

/* Escape User Input */

function escapeHTML(value) {
    const div = document.createElement("div");

    div.textContent = String(value ?? "");

    return div.innerHTML;
}

/* Save Data */

async function saveData() {
    if (!storageReady) {
        throw Error('Storage unavailable. Reload before editing.');
    }
    await reminderRequest('PUT', medicines);
}

function showMessage(text, isError = false) {
    const message = $('message');
    message.textContent = text;
    message.classList.toggle('error', isError);
}

function snapshotMedicines() {
    return medicines.map(medicine => ({ ...medicine, takenDates: [...medicine.takenDates] }));
}

/* Date Display */

function updateDate() {
    $("todayDate").textContent =
        new Date().toLocaleDateString("en-US", {
            weekday: "long",
            year: "numeric",
            month: "long",
            day: "numeric"
        });
}

/* Check Active Schedule */

function isActive(medicine) {
    return today() >= medicine.startDate &&
           today() <= medicine.endDate;
}

/* Check Taken */

function isTaken(medicine) {
    return medicine.takenDates.includes(today());
}

/* Medicine Status */

function getStatus(medicine) {

    if (!isActive(medicine)) {
        return "Inactive";
    }

    if (isTaken(medicine)) {
        return "Taken";
    }

    if (medicine.time < currentTime()) {
        return "Overdue";
    }

    return "Pending";
}

/* Reset Form */

function resetForm() {
    form.reset(); $("timeRows").replaceChildren(); $("addTime").disabled=false;

    $("editId").value = "";
    $("startDate").value = today();
    $("endDate").value = today();

    $("formTitle").textContent = "Add Medicine";
    $("saveBtn").textContent = "Save Medicine";
    $("cancelBtn").hidden = true;
}

/* Add or Update Medicine */

form.addEventListener("submit", async function(event) {

    event.preventDefault();
    const saveButton = $('saveBtn');
    const previous = snapshotMedicines();

    const name = $("medicineName").value.trim();
    const dosage = $("dosage").value.trim();
    const time = $("medicineTime").value;
    const startDate = $("startDate").value;
    const endDate = $("endDate").value;
    const instruction = $("instruction").value.trim();
    const editId = $("editId").value;

    if (!name || !dosage) {
        showMessage("Please complete all required fields.", true);
        return;
    }

    if (endDate < startDate) {
        showMessage("End date cannot be before start date.", true);
        return;
    }

    const details = {
        name,
        dosage,
        time,
        startDate,
        endDate,
        instruction,
        type: $('medicineType').value,
        strength: $('strength').value.trim(),
        mealInstruction: $('mealInstruction').value,
        notes: $('notes').value.trim(),
        stock: $('stock').value === '' ? null : Number($('stock').value)
    };

    if (editId) {

        const medicine = medicines.find(
            item => String(item.id) === editId
        );

        if (medicine) {
            Object.assign(medicine, details);
        }

    } else {

        const extra = [...$('timeRows').querySelectorAll('input')].map(input => input.value).filter(Boolean);
        if (extra.some(value => !/^([01]\d|2[0-3]):[0-5]\d$/.test(value))) {
            showMessage('Use HH:MM for additional times.', true);
            return;
        }
        for (const [index, reminderTime] of [...new Set([time, ...extra])].entries()) {
            medicines.push({ id: Date.now() + index, ...details, time: reminderTime, takenDates: [], lastNotified: '' });
        }
    }

    saveButton.disabled = true;
    try {
        await saveData();
        resetForm();
        renderAll();
        showMessage('Medicine reminder saved.');
    } catch (error) {
        medicines = previous;
        showMessage(error.message, true);
    } finally {
        saveButton.disabled = false;
    }
});

/* Dashboard Statistics */

function updateStats() {

    const active = medicines.filter(isActive);

    const total = active.length;

    const taken = active.filter(
        medicine => getStatus(medicine) === "Taken"
    ).length;

    const pending = active.filter(
        medicine => getStatus(medicine) === "Pending"
    ).length;

    const overdue = active.filter(
        medicine => getStatus(medicine) === "Overdue"
    ).length;

    $("totalCount").textContent = total;
    $("takenCount").textContent = taken;
    $("pendingCount").textContent = pending;
    $("overdueCount").textContent = overdue;

    const progress = total
        ? Math.round((taken / total) * 100)
        : 0;

    $("progressText").textContent = `${progress}%`;
    $("progressBar").style.width = `${progress}%`;
}

/* Today's Schedule */

function renderSchedule() {

    const active = medicines
        .filter(isActive).filter(m=>$("scheduleFilter").value==="All"||getStatus(m)===$("scheduleFilter").value)
        .sort((a, b) => a.time.localeCompare(b.time));

    const container = $("scheduleList");

    if (!active.length) {

        container.innerHTML = `
            <p class="empty">
                No reminders match this filter.
            </p>
        `;

        return;
    }

    container.innerHTML = active.map(medicine => {

        const status = getStatus(medicine);
        const taken = isTaken(medicine);

        return `
            <div class="medicine-card">

                <div class="card-top">

                    <h3>💊 ${escapeHTML(medicine.name)}</h3>

                    <span class="status ${status.toLowerCase()}">
                        ${status}
                    </span>

                </div>

                <p>
                    Dosage: ${escapeHTML(medicine.dosage)}
                </p>
                <p>Type: ${escapeHTML(medicine.type || "Not specified")}${medicine.strength ? ` · Strength: ${escapeHTML(medicine.strength)}` : ""}</p>

                <p>
                    Time: ${formatTime(medicine.time)}
                </p>

                <p>
                    Instructions:
                    ${escapeHTML(
                        [medicine.instruction, medicine.mealInstruction, medicine.notes].filter(Boolean).join(" · ") || "Not provided"
                    )}
                </p>
                ${medicine.stock === null || medicine.stock === undefined ? "" : `<p>Remaining stock: ${escapeHTML(medicine.stock)}</p>`}

                <button
                    class="${taken ? "undo-btn" : "taken-btn"}"
                    type="button"
                    data-action="toggle-taken"
                    data-id="${escapeHTML(medicine.id)}">

                    ${taken ? "Undo Taken" : "✓ Mark as Taken"}

                </button>

            </div>
        `;

    }).join("");
}

/* Mark Medicine Taken */

async function toggleTaken(id) {

    const medicine = medicines.find(
        item => String(item.id) === String(id)
    );

    if (!medicine || !isActive(medicine)) {
        return;
    }

    const previous = snapshotMedicines();
    if (isTaken(medicine)) {
        medicine.takenDates = medicine.takenDates.filter(date => date !== today());
    } else {
        medicine.takenDates.push(today());
    }

    try {
        await saveData();
        renderAll();
        showMessage(isTaken(medicine) ? 'Dose marked as taken.' : 'Dose marked as not taken.');
    } catch (error) {
        medicines = previous;
        renderAll();
        showMessage(error.message, true);
    }
}

/* All Medicines Table */

function renderTable() {

    const table = $("medicineTable");
    const search = $("medicineSearch").value.trim().toLowerCase();
    const visible = medicines.filter(medicine => medicine.name.toLowerCase().includes(search));

    if (!visible.length) {

        table.innerHTML = `
            <tr>
                <td colspan="7" class="empty">
                    ${medicines.length ? 'No matching medicines.' : 'No medicines added yet.'}
                </td>
            </tr>
        `;

        return;
    }

    table.innerHTML = visible.map(medicine => {

        const status = getStatus(medicine);

        return `
            <tr>

                <td>${escapeHTML(medicine.name)}</td>

                <td>${escapeHTML(medicine.dosage)}</td>

                <td>${formatTime(medicine.time)}</td>

                <td>${escapeHTML(medicine.startDate)}</td>

                <td>${escapeHTML(medicine.endDate)}</td>

                <td>
                    <span class="status ${status.toLowerCase()}">
                        ${status}
                    </span>
                </td>

                <td>
                    <div class="actions">

                        <button class="edit-btn" type="button"
                            data-action="edit" data-id="${escapeHTML(medicine.id)}">
                            Edit
                        </button>

                        <button class="delete-btn" type="button"
                            data-action="delete" data-id="${escapeHTML(medicine.id)}">
                            Delete
                        </button>

                    </div>
                </td>

            </tr>
        `;

    }).join("");
}

/* Edit Medicine */

function editMedicine(id) {
    $("timeRows").replaceChildren();$("addTime").disabled=true;

    const medicine = medicines.find(
        item => String(item.id) === String(id)
    );

    if (!medicine) return;

    $("editId").value = medicine.id;
    $("medicineName").value = medicine.name;
    $("medicineType").value = medicine.type || "";
    $("strength").value = medicine.strength || "";
    $("dosage").value = medicine.dosage;
    $("medicineTime").value = medicine.time;
    $("startDate").value = medicine.startDate;
    $("endDate").value = medicine.endDate;
    $("instruction").value = medicine.instruction;
    $("mealInstruction").value = medicine.mealInstruction || "";
    $("notes").value = medicine.notes || "";
    $("stock").value = medicine.stock ?? "";

    $("formTitle").textContent = "Edit Medicine";
    $("saveBtn").textContent = "Update Medicine";
    $("cancelBtn").hidden = false;

    $("add-medicine").scrollIntoView({
        behavior: "smooth"
    });
}

$("cancelBtn").addEventListener("click", resetForm);

/* Delete Medicine */

async function deleteMedicine(id) {

    if (!confirm("Delete this medicine reminder?")) {
        return;
    }

    const previous = snapshotMedicines();
    medicines = medicines.filter(medicine => String(medicine.id) !== String(id));

    if ($("editId").value === String(id)) {
        resetForm();
    }

    try {
        await saveData();
        renderAll();
        showMessage('Medicine reminder deleted.');
    } catch (error) {
        medicines = previous;
        renderAll();
        showMessage(error.message, true);
    }
}

$("scheduleList").addEventListener("click", event => {
    const button = event.target.closest('[data-action="toggle-taken"]');
    if (button) {
        toggleTaken(button.dataset.id).catch(error => showMessage(error.message, true));
    }
});

$("medicineTable").addEventListener("click", event => {
    const button = event.target.closest('[data-action]');
    if (!button) return;
    const action = button.dataset.action;
    const operation = action === 'edit' ? editMedicine(button.dataset.id)
        : action === 'delete' ? deleteMedicine(button.dataset.id)
            : null;
    if (operation?.catch) operation.catch(error => showMessage(error.message, true));
});

/* Enable Browser Notification */

$("notificationBtn").addEventListener(
    "click",
    async function() {

        if (!("Notification" in window)) {
            alert("Your browser does not support notifications.");
            return;
        }

        try {

            const permission =
                await Notification.requestPermission();

            if (permission === "granted") {

                this.textContent = "✓ Notifications Enabled";

                checkReminders().catch(error => showMessage(error.message, true));
    updateAdherence();

            } else {

                alert("Notification permission was not granted.");

            }

        } catch {

            showMessage("Browser notifications are unavailable.", true);

        }

    }
);

/* Automatic Reminder */

async function checkReminders() {

    const due = medicines.filter(medicine =>
        isActive(medicine) &&
        !isTaken(medicine) &&
        medicine.time <= currentTime()
    );

    const container = $("reminderList");

    if (!due.length) {

        container.innerHTML = `
            <p class="empty">
                No reminders due right now.
            </p>
        `;

    } else {

        container.innerHTML = due.map(medicine => `
            <div class="reminder-alert">

                <strong>🔔 ${escapeHTML(medicine.name)}</strong>

                <p>
                    Scheduled time: ${formatTime(medicine.time)}
                </p>

                <p>
                    Check your prescribed instructions.
                </p>

            </div>
        `).join("");

    }

    let changed = false;

    due.forEach(medicine => {

        if (
            medicine.lastNotified !== today() &&
            "Notification" in window &&
            Notification.permission === "granted"
        ) {

            try {

                new Notification("MediReminder", {
                    body: `A medicine reminder scheduled for ${
                        formatTime(medicine.time)
                    } is due.`
                });

                medicine.lastNotified = today();

                changed = true;

            } catch(error) {
                showMessage(error.message, true);

            }
        }

    });

    if (changed) {
        await saveData();
    }
}

/* Restore Notification State */

if (
    "Notification" in window &&
    Notification.permission === "granted"
) {
    $("notificationBtn").textContent =
        "✓ Notifications Enabled";
}

/* Render All Sections */

function renderAll() {

    updateDate();
    updateStats();
    renderWeek();
    renderSchedule();
    renderTable();
    checkReminders().catch(e=>console.error(e));
    updateAdherence();

}

function renderWeek(){
 if(!selectedDay)selectedDay=today();
 const cursor=new Date(calendarCursor);
 let start,count,label;
 if(calendarView==='month'){
  start=new Date(cursor.getFullYear(),cursor.getMonth(),1);
  start.setDate(1-start.getDay());
  count=42;
  label=cursor.toLocaleDateString('en-US',{month:'long',year:'numeric'});
 }else{
  start=new Date(cursor);
  start.setDate(cursor.getDate()-cursor.getDay());
  count=7;
  label=`Week of ${start.toLocaleDateString('en-US',{month:'short',day:'numeric'})}`;
 }
 $('calendarLabel').textContent=label;
 const days=Array.from({length:count},(_,index)=>{
  const date=new Date(start);date.setDate(start.getDate()+index);
  const key=date.getFullYear()+'-'+String(date.getMonth()+1).padStart(2,'0')+'-'+String(date.getDate()).padStart(2,'0');
  const scheduled=medicines.filter(m=>m.startDate<=key&&m.endDate>=key).length;
  const outside=calendarView==='month'&&date.getMonth()!==cursor.getMonth();
  return `<button type="button" class="week-day ${key===selectedDay?'selected':''} ${outside?'outside-month':''}" data-date="${key}" aria-pressed="${key===selectedDay}"><span>${date.toLocaleDateString('en-US',{weekday:'short',day:'numeric'})}</span>${scheduled?`<small>${scheduled} scheduled</small>`:''}</button>`;
 });
 $('weekDays').innerHTML=days.join('');
 const rows=medicines.filter(m=>m.startDate<=selectedDay&&m.endDate>=selectedDay).sort((a,b)=>a.time.localeCompare(b.time));
 $('dayHistory').innerHTML=rows.map(m=>`<div class="history-row"><div><strong>${escapeHTML(m.name)}</strong><p>${formatTime(m.time)} · ${escapeHTML(m.dosage)}</p></div><span class="status ${m.takenDates.includes(selectedDay)?'taken':'pending'}">${m.takenDates.includes(selectedDay)?'Taken':selectedDay<today()?'Not recorded':'Scheduled'}</span></div>`).join('')||'<p class="empty">No reminders for this date.</p>';
}
$('weekDays').onclick=e=>{const b=e.target.closest('[data-date]');if(b){selectedDay=b.dataset.date;renderWeek();}};
$('weekly').addEventListener('click',e=>{
 const view=e.target.closest('[data-calendar-view]');if(view){calendarView=view.dataset.calendarView;calendarCursor=new Date(selectedDay+'T12:00:00');renderWeek();return}
 if(e.target.closest('#previousPeriod')||e.target.closest('#nextPeriod')){
  const direction=e.target.closest('#previousPeriod')?-1:1;
  if(calendarView==='month')calendarCursor.setMonth(calendarCursor.getMonth()+direction);
  else calendarCursor.setDate(calendarCursor.getDate()+direction*7);
  selectedDay=calendarView==='month'
   ?calendarCursor.getFullYear()+'-'+String(calendarCursor.getMonth()+1).padStart(2,'0')+'-01'
   :calendarCursor.getFullYear()+'-'+String(calendarCursor.getMonth()+1).padStart(2,'0')+'-'+String(calendarCursor.getDate()).padStart(2,'0');
  renderWeek();
 }
});
$('scheduleFilter').onchange=renderSchedule;
$('addTime').onclick=()=>{if($('timeRows').children.length>=8)return;const row=document.createElement('div');row.className='time-row';const input=document.createElement('input');input.type='time';input.required=true;input.setAttribute('aria-label','Additional prescribed time');const remove=document.createElement('button');remove.type='button';remove.textContent='Remove';remove.onclick=()=>row.remove();row.append(input,remove);$('timeRows').append(row);};
/* Initialize Application */

function updateAdherence(){const el=document.getElementById('adherence');if(!el)return;const now=new Date();const summaries=[7,30].map(n=>{let planned=0,taken=0;for(let i=1;i<=n;i++){const d=new Date(now);d.setDate(now.getDate()-i);const k=d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0');for(const m of medicines){if(m.startDate<=k&&m.endDate>=k){planned++;if(m.takenDates.includes(k))taken++}}}return `${n} days: ${planned?Math.round(taken/planned*100)+'%':'No schedule'} (${taken}/${planned} recorded; ${planned-taken} not recorded)`});el.textContent=summaries.join(' · ');const end=new Date(now);end.setDate(end.getDate()+7);const limit=end.getFullYear()+'-'+String(end.getMonth()+1).padStart(2,'0')+'-'+String(end.getDate()).padStart(2,'0');const soon=[...new Set(medicines.filter(m=>m.endDate>=today()&&m.endDate<=limit).map(m=>m.name))];const emptyStock=[...new Set(medicines.filter(m=>m.stock===0).map(m=>m.name))];const alerts=[];if(soon.length)alerts.push('Schedules ending soon: '+soon.join(', '));if(emptyStock.length)alerts.push('Recorded stock is zero: '+emptyStock.join(', '));$('refill').textContent=alerts.join(' · ')||'No recorded refill alerts. Confirm refill timing with your clinician or pharmacy.';}
resetForm();
reminderRequest('GET')
    .then(data => {
        medicines = data;
        storageReady = true;
        renderAll();
    })
    .catch(error => showMessage(error.message, true));

/* Automatic Update Every 10 Seconds */

setInterval(() => {
    renderAll();
}, 10000);

$("medicineSearch").addEventListener("input",renderTable);
