'use strict';

// Demo churches (DEMO-CHURCH): a church the platform owner made at the church account with
// an end date. The date is a calendar day in Europe/Oslo, the same day the account service
// uses: the demo runs through the end of that day.

const { isValidDate, todayIn } = require('./dates');

const DEMO_TIME_ZONE = 'Europe/Oslo';

// '2027-01-31' or null; anything else counts as "not a demo".
function demoDate(value) {
  return typeof value === 'string' && isValidDate(value) ? value : null;
}

// Whether a demo that runs through `until` is over now (null: never).
function demoEnded(until, now = new Date()) {
  const day = demoDate(until);
  return day !== null && day < todayIn(DEMO_TIME_ZONE, now);
}

module.exports = { DEMO_TIME_ZONE, demoDate, demoEnded };
