function matchesBkashPayment(intent, record) {
    const amount = Number(record.amount);
    const invoice = record.merchantInvoiceNumber || record.merchantInvoice;
    return record.paymentId === intent.providerPaymentId
        && Number.isFinite(amount)
        && amount.toFixed(2) === Number(intent.amount).toFixed(2)
        && record.currency === 'BDT'
        && record.intent === 'sale'
        && record.payerReference === `MED-${intent.id}`
        && invoice === intent.invoiceNumber;
}

function isVerifiedBkashPayment(intent, record) {
    return matchesBkashPayment(intent, record)
        && record.transactionStatus === 'Completed'
        && record.verificationStatus === 'Complete'
        && typeof record.trxId === 'string'
        && record.trxId.length > 0;
}

module.exports = { matchesBkashPayment, isVerifiedBkashPayment };
