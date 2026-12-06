function createNagadAdapter() {
    return {
        id: 'nagad',
        method: 'Nagad',
        enabled: false,
        async createPayment() {
            throw new Error('Nagad sandbox checkout is not configured; obtain authorized provider documentation and credentials first.');
        },
        async executePayment() {
            throw new Error('Nagad sandbox checkout is not configured.');
        },
        async queryPayment() {
            throw new Error('Nagad sandbox checkout is not configured.');
        }
    };
}

module.exports = { createNagadAdapter };
