const crypto = require('node:crypto');
const { createBkashAdapter } = require('./bkash-adapter');
const { createNagadAdapter } = require('./nagad-adapter');

const adapters = {
    'Demo bKash': {
        id: 'demo-bkash',
        method: 'Demo bKash',
        mode: 'demo',
        createTransactionReference: () => `TEST-${crypto.randomUUID().slice(0, 12)}`
    },
    'Demo Nagad': {
        id: 'demo-nagad',
        method: 'Demo Nagad',
        mode: 'demo',
        createTransactionReference: () => `TEST-${crypto.randomUUID().slice(0, 12)}`
    }
};

function getPaymentAdapter(method) {
    return adapters[method] || null;
}

module.exports = {
    getPaymentAdapter,
    createBkashAdapter,
    createNagadAdapter,
    paymentAdapters: adapters
};
