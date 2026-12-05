const crypto = require('node:crypto');

const phoneKey = value => String(value || '').replace(/\D/g, '').replace(/^880/, '0');

function passwordMatches(password, storedHash, hash) {
    if (typeof password !== 'string' || password.length > 128 || typeof storedHash !== 'string') {
        return false;
    }

    const actual = Buffer.from(hash(password, storedHash.split(':')[0]));
    const expected = Buffer.from(storedHash);
    return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
}

function validDate(value) {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
        return false;
    }

    const [year, month, day] = value.split('-').map(Number);
    if (year < 1 || month < 1 || month > 12) {
        return false;
    }

    const leapYear = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
    const daysInMonth = [31, leapYear ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
    return day >= 1 && day <= daysInMonth[month - 1];
}

function validReminder(reminder) {
    const allowedKeys = new Set([
        'id', 'name', 'type', 'strength', 'dosage', 'time', 'startDate', 'endDate',
        'instruction', 'mealInstruction', 'notes', 'stock', 'takenDates', 'lastNotified',
        'sourceVisit', 'sourceIndex'
    ]);

    return !!reminder
        && typeof reminder === 'object'
        && !Array.isArray(reminder)
        && Object.keys(reminder).every(key => allowedKeys.has(key))
        && ['string', 'number'].includes(typeof reminder.id)
        && typeof reminder.name === 'string'
        && reminder.name.trim().length > 0
        && reminder.name.length <= 200
        && (reminder.type === undefined || ['', 'Tablet', 'Capsule', 'Syrup', 'Drops', 'Inhaler', 'Other'].includes(reminder.type))
        && (reminder.strength === undefined || (typeof reminder.strength === 'string' && reminder.strength.length <= 100))
        && typeof reminder.dosage === 'string'
        && (reminder.instruction === undefined || (typeof reminder.instruction === 'string' && reminder.instruction.length <= 500))
        && (reminder.mealInstruction === undefined || ['', 'Before meal', 'After meal', 'With meal', 'Empty stomach'].includes(reminder.mealInstruction))
        && (reminder.notes === undefined || (typeof reminder.notes === 'string' && reminder.notes.length <= 500))
        && (reminder.stock === undefined || reminder.stock === null || (Number.isInteger(reminder.stock) && reminder.stock >= 0 && reminder.stock <= 100000))
        && typeof reminder.time === 'string'
        && /^([01]\d|2[0-3]):[0-5]\d$/.test(reminder.time)
        && validDate(reminder.startDate)
        && validDate(reminder.endDate)
        && reminder.startDate <= reminder.endDate
        && Array.isArray(reminder.takenDates)
        && reminder.takenDates.every(validDate)
        && (reminder.lastNotified === undefined || reminder.lastNotified === '' || validDate(reminder.lastNotified))
        && (reminder.sourceVisit === undefined || typeof reminder.sourceVisit === 'string')
        && (reminder.sourceIndex === undefined || (Number.isInteger(reminder.sourceIndex) && reminder.sourceIndex >= 0));
}

function profileFields(body, role) {
    const output = {};
    for (const key of ['fullName', 'phone', ...(role === 'patient' ? ['gender', 'bloodGroup', 'allergies'] : [])]) {
        if (typeof body[key] === 'string') {
            output[key] = key === 'phone' ? phoneKey(body[key]) : body[key].trim().slice(0, 200);
        }
    }

    if (
        role === 'patient'
        && body.age !== undefined
        && body.age !== ''
        && Number.isInteger(Number(body.age))
        && Number(body.age) >= 0
        && Number(body.age) <= 130
    ) {
        output.age = Number(body.age);
    }

    return output;
}

module.exports = { validDate, validReminder, phoneKey, passwordMatches, profileFields };
