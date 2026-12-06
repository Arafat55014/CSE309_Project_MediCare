// Shared API & Auth client for Medicare frontend
(function (global) {
    const TOKEN_KEY = 'citycare_jwt_token';
    const USER_KEY = 'citycare_auth_user';
    const ACTIVE_APPOINTMENT_KEY = 'citycare_active_appointment_id';

    function getApiBase() { return '/api'; }

    function escapeHtml(value) {
        return String(value == null ? '' : value).replace(/[&<>"']/g, function (ch) {
            return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch];
        });
    }

    function setSession(token, user) {
        sessionStorage.setItem(TOKEN_KEY, token);
        sessionStorage.setItem(USER_KEY, JSON.stringify(user));
    }

    function getToken() {
        return sessionStorage.getItem(TOKEN_KEY);
    }

    function getUser() {
        try {
            return JSON.parse(sessionStorage.getItem(USER_KEY) || 'null');
        } catch (_e) {
            return null;
        }
    }

    function clearSession() {
        sessionStorage.removeItem(TOKEN_KEY);
        sessionStorage.removeItem(USER_KEY);
        sessionStorage.removeItem(ACTIVE_APPOINTMENT_KEY);
    }

    function setActiveAppointmentId(id) {
        sessionStorage.setItem(ACTIVE_APPOINTMENT_KEY, id);
    }

    function getActiveAppointmentId() {
        return sessionStorage.getItem(ACTIVE_APPOINTMENT_KEY);
    }

    async function apiFetch(path, options = {}) {
        const headers = Object.assign({ 'Content-Type': 'application/json' }, options.headers || {});
        const token = getToken();
        if (token) {
            headers.Authorization = 'Bearer ' + token;
        }

        const res = await fetch(getApiBase() + path, Object.assign({}, options, { headers }));
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
            if(res.status===401 && path!=='/auth/login'){
                const returnTo=location.pathname==='/telemedicine/demo-pay.html'?location.pathname+location.search:'';
                clearSession();
                location.replace('/login.html'+(returnTo?'?returnTo='+encodeURIComponent(returnTo):''));
            }
            const err = new Error(data.error || 'Request failed (' + res.status + ')');
            err.status = res.status;
            err.details = data.details;
            throw err;
        }
        return data;
    }

    global.CityCareAPI = {
        escapeHtml,
        setSession,
        getToken,
        getUser,
        clearSession,
        setActiveAppointmentId,
        getActiveAppointmentId,
        apiFetch
    };
})(window);
