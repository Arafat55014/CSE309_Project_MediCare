
if (CityCareAPI.getUser()?.role !== 'patient') { location.replace('/login.html'); throw Error('Patient login required'); }
function reminderRequest(method, data) {const x=new XMLHttpRequest();x.open(method,'/api/reminders',false);x.setRequestHeader('Authorization','Bearer '+CityCareAPI.getToken());x.setRequestHeader('Content-Type','application/json');x.send(data===undefined?null:JSON.stringify(data));if(x.status!==200)throw Error('Reminder storage unavailable');return JSON.parse(x.responseText);}

let medicines = [];
let selectedDay = "";
let storageReady = false;

try {
    medicines = reminderRequest('GET'); storageReady=true;

    if (!Array.isArray(medicines)) {
        medicines = [];
    }
} catch {
    medicines = [];
}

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

function saveData() {
    if(!storageReady){alert("Storage unavailable. Reload before editing.");throw Error("Storage unavailable");}try{reminderRequest('PUT',medicines);}catch(e){alert("Changes could not be saved. Reload to restore saved data.");throw e;}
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

form.addEventListener("submit", function(event) {

    event.preventDefault();

    const name = $("medicineName").value.trim();
    const dosage = $("dosage").value.trim();
    const time = $("medicineTime").value;
    const startDate = $("startDate").value;
    const endDate = $("endDate").value;
    const instruction = $("instruction").value.trim();
    const editId = $("editId").value;

    if (!name || !dosage) {
        alert("Please complete all required fields.");
        return;
    }

    if (endDate < startDate) {
        alert("End date cannot be before start date.");
        return;
    }

    const details = {
        name,
        dosage,
        time,
        startDate,
        endDate,
        instruction
    };

    if (editId) {

        const medicine = medicines.find(
            item => String(item.id) === editId
        );

        if (medicine) {
            Object.assign(medicine, details);
        }

    } else {

        const extra=[...$('timeRows').querySelectorAll('input')].map(x=>x.value).filter(Boolean);if(extra.some(x=>!/^([01]\d|2[0-3]):[0-5]\d$/.test(x))){alert('Use HH:MM for additional times');return;}for(const [i,t] of [...new Set([time,...extra])].entries())medicines.push({id:Date.now()+i,...details,time:t,takenDates:[],lastNotified:""});

    }

    saveData();
    resetForm();
    renderAll();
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

                <p>
                    Time: ${formatTime(medicine.time)}
                </p>

                <p>
                    Instructions:
                    ${escapeHTML(
                        medicine.instruction || "Not provided"
                    )}
                </p>

                <button
                    class="${taken ? "undo-btn" : "taken-btn"}"
                    onclick="toggleTaken(${medicine.id})">

                    ${taken ? "Undo Taken" : "✓ Mark as Taken"}

                </button>

            </div>
        `;

    }).join("");
}

/* Mark Medicine Taken */

function toggleTaken(id) {

    const medicine = medicines.find(
        item => item.id === id
    );

    if (!medicine || !isActive(medicine)) {
        return;
    }

    if (isTaken(medicine)) {

        medicine.takenDates =
            medicine.takenDates.filter(
                date => date !== today()
            );

    } else {

        medicine.takenDates.push(today());

    }

    saveData();
    renderAll();
}

/* All Medicines Table */

function renderTable() {

    const table = $("medicineTable");

    if (!medicines.length) {

        table.innerHTML = `
            <tr>
                <td colspan="7" class="empty">
                    No medicines added yet.
                </td>
            </tr>
        `;

        return;
    }

    table.innerHTML = medicines.filter(m=>m.name.toLowerCase().includes($("medicineSearch").value.toLowerCase())).map(medicine => {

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

                        <button class="edit-btn"
                            onclick="editMedicine(${medicine.id})">
                            Edit
                        </button>

                        <button class="delete-btn"
                            onclick="deleteMedicine(${medicine.id})">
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
        item => item.id === id
    );

    if (!medicine) return;

    $("editId").value = medicine.id;
    $("medicineName").value = medicine.name;
    $("dosage").value = medicine.dosage;
    $("medicineTime").value = medicine.time;
    $("startDate").value = medicine.startDate;
    $("endDate").value = medicine.endDate;
    $("instruction").value = medicine.instruction;

    $("formTitle").textContent = "Edit Medicine";
    $("saveBtn").textContent = "Update Medicine";
    $("cancelBtn").hidden = false;

    $("add-medicine").scrollIntoView({
        behavior: "smooth"
    });
}

$("cancelBtn").addEventListener("click", resetForm);

/* Delete Medicine */

function deleteMedicine(id) {

    if (!confirm("Delete this medicine reminder?")) {
        return;
    }

    medicines = medicines.filter(
        medicine => medicine.id !== id
    );

    if ($("editId").value === String(id)) {
        resetForm();
    }

    saveData();
    renderAll();
}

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

                checkReminders();

            } else {

                alert("Notification permission was not granted.");

            }

        } catch {

            alert("Browser notifications are unavailable.");

        }

    }
);

/* Automatic Reminder */

function checkReminders() {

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

                console.log("Notification unavailable.");

            }
        }

    });

    if (changed) {
        saveData();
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
    checkReminders();

}

function renderWeek(){
 const now=new Date();const days=[];for(let i=-3;i<=3;i++){const d=new Date(now);d.setDate(now.getDate()+i);const key=d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0');days.push({key,label:d.toLocaleDateString('en-US',{weekday:'short',day:'numeric'})});}if(!selectedDay)selectedDay=today();
 $('weekDays').innerHTML=days.map(d=>`<button type="button" class="week-day ${d.key===selectedDay?'selected':''}" data-date="${d.key}">${d.label}</button>`).join('');
 const rows=medicines.filter(m=>m.startDate<=selectedDay&&m.endDate>=selectedDay).sort((a,b)=>a.time.localeCompare(b.time));$('dayHistory').innerHTML=rows.map(m=>`<div class="history-row"><div><strong>${escapeHTML(m.name)}</strong><p>${formatTime(m.time)} · ${escapeHTML(m.dosage)}</p></div><span class="status ${m.takenDates.includes(selectedDay)?'taken':'pending'}">${m.takenDates.includes(selectedDay)?'Taken':selectedDay<today()?'Not recorded':'Scheduled'}</span></div>`).join('')||'<p class="empty">No reminders for this date.</p>';
}
$('weekDays').onclick=e=>{const b=e.target.closest('[data-date]');if(b){selectedDay=b.dataset.date;renderWeek();}};
$('scheduleFilter').onchange=renderSchedule;
$('addTime').onclick=()=>{if($('timeRows').children.length>=8)return;const row=document.createElement('div');row.className='time-row';const input=document.createElement('input');input.type='time';input.required=true;input.setAttribute('aria-label','Additional prescribed time');const remove=document.createElement('button');remove.type='button';remove.textContent='Remove';remove.onclick=()=>row.remove();row.append(input,remove);$('timeRows').append(row);};
/* Initialize Application */

resetForm();
renderAll();

/* Automatic Update Every 10 Seconds */

setInterval(renderAll, 10000);

$("medicineSearch").addEventListener("input",renderTable);
