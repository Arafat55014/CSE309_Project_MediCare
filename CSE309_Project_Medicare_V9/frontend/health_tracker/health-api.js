const HealthAPI = (() => {

    const BASE_URL = '/api';
    const TOKEN_KEY = 'citycare_jwt_token';
    const USER_KEY = 'citycare_auth_user';

    function getToken() {
        return sessionStorage.getItem(TOKEN_KEY);
    }

    function getUser() {
        try {
            return JSON.parse(
                sessionStorage.getItem(USER_KEY) || 'null'
            );
        } catch {
            return null;
        }
    }

    async function request(path, options = {}) {

        const headers = {
            'Content-Type': 'application/json',
            ...options.headers
        };

        const token = getToken();

        if (token) {
            headers.Authorization = `Bearer ${token}`;
        }

        const response = await fetch(BASE_URL + path, {
            ...options,
            headers
        });

        const data = await response.json();

        if (!response.ok) {
            throw new Error(
                data.message || 'Request failed'
            );
        }

        return data;
    }

    async function login(username, password) {

        const data = await request('/auth/login', {
            method: 'POST',
            body: JSON.stringify({
                username,
                password
            })
        });

        sessionStorage.setItem(
            TOKEN_KEY,
            data.token
        );

        sessionStorage.setItem(
            USER_KEY,
            JSON.stringify(data.user)
        );

        return data;
    }

    function logout() {
        sessionStorage.removeItem(TOKEN_KEY);
        sessionStorage.removeItem(USER_KEY);

        location.href = '/login.html';
    }

    return {
        login,
        logout,
        getToken,
        getUser,

        getRecords: () =>
            request('/health/records'),

        addRecord: data =>
            request('/health/records', {
                method: 'POST',
                body: JSON.stringify(data)
            }),

        updateRecord: (id, data) =>
            request('/health/records/' +
                encodeURIComponent(id), {
                method: 'PUT',
                body: JSON.stringify(data)
            }),

        deleteRecord: id =>
            request('/health/records/' +
                encodeURIComponent(id), {
                method: 'DELETE'
            }),

        getTrends: (days = 7) =>
            request('/health/trends?days=' + days)
    };

})();