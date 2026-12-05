const Clinic = (() => {
    const api = CityCareAPI;
    let doctors = [];

    const ready = api.apiFetch('/doctors').then(result => {
        doctors = result.doctors.map(doctor => ({
            ...doctor,
            name: doctor.full_name,
            department: doctor.specialty
        }));
    });

    const session = () => api.getUser();
    const patients = () => api.apiFetch('/clinic/visits');
    const save = rows => api.apiFetch('/clinic/visits', {
        method: 'PUT',
        body: JSON.stringify(rows)
    });
    const doctor = id => doctors.find(item => item.id === id);

    function requireRole(role) {
        const user = session();
        if (!user || user.role !== role || !api.getToken()) {
            location.replace('/login.html');
            throw Error('Sign in required');
        }
        return user;
    }

    async function logout() {
        try {
            await api.apiFetch('/auth/logout', { method: 'POST' });
        } finally {
            api.clearSession();
            sessionStorage.removeItem('activeVisitId');
            location.href = '/login.html';
        }
    }

    function doctorSelect(departmentId, selectId) {
        const department = document.getElementById(departmentId);
        const select = document.getElementById(selectId);
        const refresh = () => {
            select.replaceChildren(new Option('Select doctor', ''));
            doctors
                .filter(item => item.department === department.value)
                .forEach(item => select.add(new Option(item.name, item.id)));
        };
        department.addEventListener('change', refresh);
        ready.then(refresh);
        return refresh;
    }

    const normalize = value => String(value || '').trim().toLowerCase();
    const normalizePhone = value => normalize(value).replace(/[^0-9]/g, '').replace(/^880/, '0');

    function owns(visit) {
        const user = session();
        if (!user || user.role !== 'patient') return false;
        return visit.patientAccount
            ? normalize(visit.patientAccount) === normalize(user.username)
            : normalize(visit.uniqueId) === normalize(user.username)
                || (/^\+?[0-9 ]+$/.test(user.username) && normalizePhone(visit.phone) === normalizePhone(user.username));
    }

    async function viewPrescription(id) {
        const rows = await patients();
        const visit = rows.find(item => item.uniqueId === id && owns(item));
        if (!visit || visit.prescriptionState === 'Draft' || !visit.prescribedMedicines?.length) {
            alert('No finalized prescription is available.');
            return;
        }
        sessionStorage.setItem('patientPrescriptionId', id);
        location.href = 'patient_prescription.html';
    }

    return { ready, session, patients, save, doctor, requireRole, logout, doctorSelect, owns, viewPrescription };
})();
