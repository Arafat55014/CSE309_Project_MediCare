const SANDBOX_API = 'https://tokenized.sandbox.bka.sh/v2/tokenized-checkout';
const SANDBOX_CHECKOUT_HOST = 'sandbox.payment.bkash.com';

function configuration(env = process.env) {
    const enabled = env.BKASH_SANDBOX_ENABLED === 'true';
    const keys = ['BKASH_APP_KEY', 'BKASH_APP_SECRET', 'BKASH_USERNAME', 'BKASH_PASSWORD'];
    const present = keys.filter(key => String(env[key] || '').trim());

    if (!enabled) {
        return { enabled: false };
    }

    if (present.length !== keys.length) {
        throw new Error('BKASH_SANDBOX_ENABLED requires all four bKash sandbox credentials.');
    }

    let callbackBase;
    try {
        callbackBase = new URL(env.BKASH_CALLBACK_BASE_URL);
    } catch {
        throw new Error('BKASH_CALLBACK_BASE_URL must be a public HTTPS URL.');
    }
    if (callbackBase.protocol !== 'https:' || callbackBase.username || callbackBase.password) {
        throw new Error('BKASH_CALLBACK_BASE_URL must be a public HTTPS URL.');
    }

    return {
        enabled: true,
        appKey: env.BKASH_APP_KEY,
        appSecret: env.BKASH_APP_SECRET,
        username: env.BKASH_USERNAME,
        password: env.BKASH_PASSWORD,
        callbackBase: callbackBase.origin
    };
}

function createBkashAdapter(env = process.env, fetchImpl = globalThis.fetch) {
    const config = configuration(env);
    let token = null;
    let refreshPromise = null;
    let tokenRequests = [];

    async function request(endpoint, body, headers = {}) {
        let response;
        try {
            response = await fetchImpl(`${SANDBOX_API}${endpoint}`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', Accept: 'application/json', ...headers },
                body: JSON.stringify(body),
                signal: AbortSignal.timeout(30000)
            });
        } catch {
            throw new Error('Unable to reach the bKash sandbox.');
        }

        let data;
        try {
            data = await response.json();
        } catch {
            throw new Error('The bKash sandbox returned an invalid response.');
        }
        if (!response.ok || data.errorMessageEn || data.statusCode && data.statusCode !== '0000') {
            const code = data.externalCode || data.statusCode || response.status;
            throw new Error(`The bKash sandbox rejected the request (${code}).`);
        }
        return data;
    }

    async function accessToken() {
        if (!config.enabled) {
            throw new Error('The authorized bKash sandbox is not enabled.');
        }
        if (token && token.expiresAt > Date.now() + 5 * 60 * 1000) {
            return token.idToken;
        }
        if (refreshPromise) {
            return refreshPromise;
        }

        refreshPromise = (async () => {
            tokenRequests = tokenRequests.filter(at => Date.now() - at < 60 * 60 * 1000);
            if (tokenRequests.length >= 2) {
                throw new Error('bKash token endpoint rate limit reached; wait before retrying.');
            }
            tokenRequests.push(Date.now());
            const renewing = token && token.refreshToken;
            const response = await request(
                renewing ? '/auth/refresh-token' : '/auth/grant-token',
                {
                    app_key: config.appKey,
                    app_secret: config.appSecret,
                    ...(renewing ? { refresh_token: token.refreshToken } : {})
                },
                { username: config.username, password: config.password }
            );
            if (!response.id_token || !response.refresh_token) {
                throw new Error('The bKash sandbox did not return valid authorization tokens.');
            }
            token = {
                idToken: response.id_token,
                refreshToken: response.refresh_token,
                expiresAt: Date.now() + Number(response.expires_in || 3600) * 1000
            };
            return token.idToken;
        })();

        try {
            return await refreshPromise;
        } finally {
            refreshPromise = null;
        }
    }

    async function paymentRequest(endpoint, payload) {
        const idToken = await accessToken();
        return request(endpoint, payload, {
            Authorization: idToken,
            'X-App-Key': config.appKey
        });
    }

    return {
        enabled: config.enabled,
        async createPayment(intent) {
            const callback = new URL('/api/bkash/callback', `${config.callbackBase}/`);
            callback.searchParams.set('reference', intent.id);
            const result = await paymentRequest('/payment/create', {
                payerReference: `MED-${intent.id}`,
                callbackURL: callback.toString(),
                amount: Number(intent.amount).toFixed(2),
                currency: 'BDT',
                intent: 'sale',
                merchantInvoiceNumber: intent.invoiceNumber
            });
            let checkout;
            try {
                checkout = new URL(result.bKashURL);
            } catch {
                throw new Error('The bKash sandbox did not return a valid hosted checkout URL.');
            }
            if (checkout.protocol !== 'https:' || checkout.hostname !== SANDBOX_CHECKOUT_HOST || !result.paymentId) {
                throw new Error('The bKash sandbox returned an unexpected checkout response.');
            }
            return { paymentId: result.paymentId, checkoutURL: checkout.toString() };
        },
        executePayment(paymentId) {
            return paymentRequest('/payment/execute', { paymentId });
        },
        queryPayment(paymentId) {
            return paymentRequest('/query/payment', { paymentId });
        }
    };
}

module.exports = { createBkashAdapter, configuration };
