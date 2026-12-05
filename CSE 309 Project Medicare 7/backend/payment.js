
const crypto = require("node:crypto");

const PAYMENT_MODE = "sandbox";

const PAYMENT_METHODS = [
    "Demo bKash",
    "Demo Nagad"
];

const transactions = new Map();

function createPayment({ amount, method, appointmentId }) {
    if (!PAYMENT_METHODS.includes(method)) {
        throw new Error("Invalid payment method");
    }

    if (!Number.isFinite(amount) || amount <= 0) {
        throw new Error("Invalid payment amount");
    }

    const payment = {
        id: crypto.randomUUID(),
        appointmentId,
        amount,
        currency: "BDT",
        method,
        mode: PAYMENT_MODE,
        status: "Pending",
        createdAt: new Date().toISOString()
    };

    transactions.set(payment.id, payment);

    return { ...payment };
}

function completeTestPayment(id, outcome) {
    const payment = transactions.get(id);

    if (!payment) {
        throw new Error("Payment not found");
    }

    if (payment.status !== "Pending") {
        return { ...payment };
    }

    if (!["success", "failure", "cancel"].includes(outcome)) {
        throw new Error("Invalid test outcome");
    }

    if (outcome === "success") {
        payment.status = "Paid";
        payment.transactionId =
            "SANDBOX-" + crypto.randomUUID();
        payment.paidAt = new Date().toISOString();
    } else {
        payment.status =
            outcome === "cancel" ? "Cancelled" : "Failed";
    }

    return { ...payment };
}

function verifyPayment(id, expectedAmount) {
    const payment = transactions.get(id);

    return Boolean(
        payment &&
        payment.status === "Paid" &&
        payment.amount === expectedAmount &&
        payment.currency === "BDT" &&
        payment.mode === "sandbox"
    );
}

function getPayment(id) {
    const payment = transactions.get(id);
    return payment ? { ...payment } : null;
}

module.exports = {
    createPayment,
    completeTestPayment,
    verifyPayment,
    getPayment
};
