// Date, limit, streak, savings and dose logic, run on the real app scripts with a settable clock.
//   node tools/logic-tests.mjs           in this computer's time zone
//   node tools/logic-tests.mjs --zones   once in each of several time zones
// Every expected value is written out here. Days and times are local, so each zone must give the same answers.
import { spawnSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import vm from 'node:vm';

const here = fileURLToPath(import.meta.url);
if (process.argv.includes('--zones')) {
  let failed = 0;
  for (const TZ of ['America/New_York', 'America/Los_Angeles', 'Asia/Tokyo', 'Pacific/Auckland', 'UTC']) {
    const run = spawnSync(process.execPath, [here], { env: { ...process.env, TZ }, encoding: 'utf8' });
    const totals = run.stdout.split('\n').filter(line => /^. (tests|pass|fail|todo) \d+/.test(line)).map(line => line.slice(2)).join(', ');
    console.log(TZ.padEnd(22), run.status === 0 ? 'ok' : 'FAILED', totals);
    if (run.status !== 0) { failed++; console.log(run.stdout.split('\n').filter(line => /✖|expected|actual/.test(line)).slice(0, 30).join('\n')); }
  }
  process.exit(failed ? 1 : 0);
}

const scripts = join(dirname(here), '../app/scripts');
const source = name => readFileSync(join(scripts, name + '.html'), 'utf8').replace(/^\s*<script>/, '').replace(/<\/script>\s*$/, '');
const context = vm.createContext({ window: {}, document: {}, requestAnimationFrame: fn => fn(), localStorage: { getItem: () => null, setItem() {} } });
vm.runInContext(`{ const Real = Date; let current = Real.now();
  globalThis.Date = class extends Real { constructor(...args) { super(...(args.length ? args : [current])); } static now() { return current; } };
  globalThis.__clock = at => { current = new Real(at).getTime(); }; }`, context);
vm.runInContext(['core', 'state', 'habits', 'meds', 'today', 'settings', 'settings-meds', 'insights', 'model', 'journal', 'appointment'].map(source).join('\n') + `
;globalThis.__app = { S, applyState, todayUI, localToday, dateKey, dayOffset, dayDistance, dailyUse, limitStatus, streakHistory, nextMilestone, habitWeek,
  totals, dailyEstimatedSavings, makeMoment, trackingDoseSchedule, trackingDoseLate, medDayStatus, medAdherence, missedDoses, addDoseEvent, skipDoseEvent,
  todayActions, saveMedication, medicationDraftError, setQuitPlan, vicePlan, migrate, firstWeekChecklist, startFirstWeek, returnDay, noteForTomorrow, supplyLeft, runningLow, insightsDaily, fmtMoney, medVersion, medVersions, medTitle, journalDoseNoted, journalDayEvents, dayMeds, medicationHistoryDays,
  medChangeAsked, medChangeDefault, medChangeEarliest, undoMedicationChange, medJoinTargets, joinMedication, medicationSnapshot, restoreMedicationSnapshot, apptMeds };`, context);
const app = context.__app;
const same = (got, want) => assert.deepEqual(JSON.parse(JSON.stringify(got)), want);
const setNow = at => { context.__clock(at); app.todayUI.now = new context.Date(); };

const medication = (over = {}) => ({ id: 'daily', catalogId: '', name: 'Sample', dose: 10, unit: 'mg', freq: 2, slots: ['Morning', 'Evening'],
  startDate: '2026-01-01T09:00:00', active: true, timeline: null, alcohol: null, whyThisHelps: '', dailyLimit: null, ...over });
const slip = (at, over = {}) => ({ id: 'slip-' + at, vice: 'smoking', at, amount: 1, cost: '', triggers: [], why: '', action: 'log', kind: 'slip', createdAt: at, productType: '', ...over });
const start = (over = {}) => app.applyState(JSON.parse(JSON.stringify({ version: 5, onboarded: true, setupVersion: 3, createdAt: '2026-01-01T09:00:00',
  profile: { name: 'Sam', companion: { trackMedications: true, reminders: {} } }, vices: {}, meds: [], slips: [], cravings: [], doses: {}, journal: {}, ...over })));
const smoking = (phase, over = {}) => ({ smoking: { enabled: true, perDay: 10, costPerDay: 5, phases: [phase], ...over } });
const day = (first, second) => assert.equal(app.dateKey(first), second);

test('a date is a real calendar date', () => {
  day('2028-02-29', '2028-02-29'); day('2027-02-29', ''); day('2026-02-30', ''); day('2026-13-01', ''); day('nonsense', ''); day(null, '');
});
test('moving by days crosses months, years and leap days', () => {
  assert.equal(app.dayOffset('2026-01-31', 1), '2026-02-01');
  assert.equal(app.dayOffset('2026-03-01', -1), '2026-02-28');
  assert.equal(app.dayOffset('2028-03-01', -1), '2028-02-29');
  assert.equal(app.dayOffset('2026-12-31', 1), '2027-01-01');
  assert.equal(app.dayOffset('2027-01-01', -366), '2025-12-31');
});
test('the distance between days stays whole across clock changes', () => {
  assert.equal(app.dayDistance('2026-03-07', '2026-03-09'), 2);
  assert.equal(app.dayDistance('2026-10-31', '2026-11-02'), 2);
  assert.equal(app.dayDistance('2027-03-13', '2027-03-15'), 2);
  assert.equal(app.dayDistance('2027-12-31', '2028-01-01'), 1);
  assert.equal(app.dayDistance('2028-01-01', '2029-01-01'), 366);
  assert.equal(app.dayDistance('2026-11-02', '2026-11-01'), 0);
});

// [local now, today, yesterday, tomorrow, ten days ago]
const AWKWARD = [
  ['2026-11-04T00:05:00', '2026-11-04', '2026-11-03', '2026-11-05', '2026-10-25'],
  ['2026-11-04T23:55:00', '2026-11-04', '2026-11-03', '2026-11-05', '2026-10-25'],
  ['2026-12-01T09:40:00', '2026-12-01', '2026-11-30', '2026-12-02', '2026-11-21'],
  ['2026-12-31T23:55:00', '2026-12-31', '2026-12-30', '2027-01-01', '2026-12-21'],
  ['2027-01-01T00:05:00', '2027-01-01', '2026-12-31', '2027-01-02', '2026-12-22'],
  ['2028-02-29T09:40:00', '2028-02-29', '2028-02-28', '2028-03-01', '2028-02-19'],
  ['2026-11-01T09:40:00', '2026-11-01', '2026-10-31', '2026-11-02', '2026-10-22'],
  ['2027-03-14T09:40:00', '2027-03-14', '2027-03-13', '2027-03-15', '2027-03-04'],
];
for (const [now, today, yesterday, tomorrow, tenAgo] of AWKWARD) {
  test('at ' + now, async t => {
    setNow(now);
    const phase = { mode: 'quit', at: tenAgo + 'T09:00:00', target: 0 };
    start({ vices: smoking(phase), meds: [medication({ startDate: yesterday + 'T09:00:00' })] });
    await t.test('today and its neighbors', () => {
      assert.equal(app.localToday(), today);
      assert.equal(app.dayOffset(today, -1), yesterday);
      assert.equal(app.dayOffset(today, 1), tomorrow);
      assert.equal(app.dayDistance(yesterday, tomorrow), 2);
    });
    await t.test('streak and next milestone', () => {
      const history = app.streakHistory('smoking', new context.Date());
      assert.equal(history.days, 10);
      assert.equal(history.streakDays, 10);
      const next = app.nextMilestone('smoking', new context.Date());
      assert.equal(next.days, 14);
      assert.equal(next.daysRemaining, 4);
    });
    await t.test('the week is seven days in a row, ending today', () => {
      const week = app.habitWeek('smoking', new context.Date());
      assert.equal(week.length, 7);
      assert.equal(new Set(week.map(entry => entry.day)).size, 7);
      assert.equal(week[6].day, today);
      assert.equal(week[5].day, yesterday);
      assert.equal(week[6].today, true);
    });
    await t.test('a moment noted now lands today', () => {
      const moment = app.makeMoment('smoking', { amount: 2 });
      assert.ok(moment);
      assert.equal(app.dateKey(moment.at), today);
      app.S.slips.push(moment);
      assert.equal(app.dailyUse('smoking', today), 2);
      assert.equal(app.dailyUse('smoking', yesterday), 0);
    });
    await t.test('a dose noted now lands today, and yesterday is left to catch up', () => {
      app.addDoseEvent('daily', 0);
      const status = app.medDayStatus('daily', today);
      assert.equal(status.noted, 1);
      assert.equal(status.remaining, 1);
      same(app.missedDoses(3).map(miss => [miss.day, miss.slot]), [[yesterday, 0], [yesterday, 1]]);
    });
    await t.test('days tracked count from the plan through today', () => {
      assert.equal(app.totals(new context.Date()).daysTracked, 11);
    });
  });
}

test('a daily limit counts the day and says what is left', () => {
  setNow('2026-10-20T15:00:00');
  start({ vices: smoking({ mode: 'reduce', at: '2026-10-01T09:00:00', target: 5 }),
    slips: [slip('2026-10-20T09:00:00', { amount: 3 }), slip('2026-10-19T09:00:00', { amount: 6 })] });
  const fields = ({ used, target, rest, within }) => ({ used, target, rest, within });
  same(fields(app.limitStatus('smoking', '2026-10-20')), { used: 3, target: 5, rest: 2, within: true });
  same(fields(app.limitStatus('smoking', '2026-10-19')), { used: 6, target: 5, rest: 0, within: false });
  same(fields(app.limitStatus('smoking', '2026-10-18')), { used: 0, target: 5, rest: 5, within: true });
});
test('use at the very end of a day belongs to that day', () => {
  setNow('2026-10-20T15:00:00');
  start({ vices: smoking({ mode: 'reduce', at: '2026-10-01T09:00:00', target: 5 }),
    slips: [slip('2026-10-19T23:59:00'), slip('2026-10-20T00:00:00')] });
  assert.equal(app.dailyUse('smoking', '2026-10-19'), 1);
  assert.equal(app.dailyUse('smoking', '2026-10-20'), 1);
});

test('a logged moment restarts nothing, streak restarts the streak, full restarts both', () => {
  setNow('2026-10-20T15:00:00');
  const phase = { mode: 'quit', at: '2026-10-01T09:00:00', target: 0 };
  start({ vices: smoking(phase), slips: [slip('2026-10-10T09:00:00')] });
  let history = app.streakHistory('smoking', new context.Date());
  same([history.days, history.streakDays], [19, 19]);
  start({ vices: smoking(phase), slips: [slip('2026-10-10T09:00:00', { action: 'streak' })] });
  history = app.streakHistory('smoking', new context.Date());
  same([history.days, history.streakDays], [19, 10]);
  start({ vices: smoking(phase), slips: [slip('2026-10-10T09:00:00', { action: 'streak' }), slip('2026-10-15T09:00:00', { action: 'full' })] });
  history = app.streakHistory('smoking', new context.Date());
  same([history.days, history.streakDays], [5, 5]);
});
test('milestones run out after a year', () => {
  setNow('2026-10-20T15:00:00');
  start({ vices: smoking({ mode: 'quit', at: '2025-10-01T09:00:00', target: 0 }) });
  assert.equal(app.nextMilestone('smoking', new context.Date()), null);
});
test('no plan means no streak', () => {
  setNow('2026-10-20T15:00:00');
  start({ vices: smoking({ mode: 'quit', at: '2026-10-25T09:00:00', target: 0 }) });
  same(app.streakHistory('smoking', new context.Date()).days, 0);
  assert.equal(app.nextMilestone('smoking', new context.Date()), null);
});

test('savings price each unit at the usual cost, and a heavy day adds nothing, never less', () => {
  setNow('2026-10-20T15:00:00');
  start({ vices: smoking({ mode: 'reduce', at: '2026-10-18T09:00:00', target: 5 }),
    slips: [slip('2026-10-18T10:00:00', { amount: 4 }), slip('2026-10-19T10:00:00', { amount: 14 })] });
  assert.equal(app.dailyEstimatedSavings('2026-10-18'), 3);
  assert.equal(app.dailyEstimatedSavings('2026-10-19'), 0);
  assert.equal(app.dailyEstimatedSavings('2026-10-20'), 5);
  const total = app.totals(new context.Date());
  same([total.daysTracked, total.smoking.baselineUnits, total.smoking.loggedUnits, total.unitsAvoided, total.estimatedSavings], [3, 30, 18, 12, 6]);
});
test('a plan begun in the afternoon counts its first day, and one later today does not yet', () => {
  setNow('2026-10-20T16:00:00');
  start({ vices: smoking({ mode: 'quit', at: '2026-10-20T15:00:00', target: 0 }) });
  assert.equal(app.dailyEstimatedSavings('2026-10-20'), 5);
  same([app.totals(new context.Date()).daysTracked, app.totals(new context.Date()).estimatedSavings], [1, 5]);
  start({ vices: smoking({ mode: 'quit', at: '2026-10-19T21:00:00', target: 0 }) });
  same([app.dailyEstimatedSavings('2026-10-19'), app.totals(new context.Date()).daysTracked], [5, 2]);
  start({ vices: smoking({ mode: 'quit', at: '2026-10-20T18:00:00', target: 0 }) });
  same([app.dailyEstimatedSavings('2026-10-20'), app.totals(new context.Date()).daysTracked], [0, 0]);
});
test('no usual amount or cost means no savings, and never NaN', () => {
  setNow('2026-10-20T15:00:00');
  start({ vices: smoking({ mode: 'quit', at: '2026-10-18T09:00:00', target: 0 }, { perDay: 0, costPerDay: 0 }) });
  assert.equal(app.dailyEstimatedSavings('2026-10-20'), 0);
  assert.equal(app.totals(new context.Date()).estimatedSavings, 0);
});
test('with nothing tracked, totals are zero', () => {
  setNow('2026-10-20T15:00:00');
  start();
  const total = app.totals(new context.Date());
  same([total.daysTracked, total.unitsAvoided, total.estimatedSavings], [0, 0, 0]);
});

test('a moment cannot be in the future, before the plan, or an impossible amount', () => {
  setNow('2026-10-20T15:00:00');
  start({ vices: smoking({ mode: 'quit', at: '2026-10-01T09:00:00', target: 0 }) });
  assert.equal(app.makeMoment('smoking', { at: new context.Date('2026-10-20T15:30:00') }), null);
  assert.equal(app.makeMoment('smoking', { at: new context.Date('2026-09-30T15:00:00') }), null);
  assert.equal(app.makeMoment('smoking', { amount: 0 }), null);
  assert.equal(app.makeMoment('smoking', { amount: 1001 }), null);
  assert.ok(app.makeMoment('smoking', { amount: 1000 }));
  assert.equal(app.makeMoment('nothing'), null);
});

const reminders = { 'daily:0': { time: '08:30', label: 'Morning' }, 'daily:1': { time: '20:30', label: 'Evening' } };
test('doses are next, then due once their time passes', () => {
  setNow('2026-10-20T08:29:00');
  start({ meds: [medication()], profile: { name: 'Sam', companion: { trackMedications: true, reminders } } });
  const prefix = () => app.trackingDoseSchedule('daily').map(dose => dose.timingLabel.split(' · ')[0]);
  same(prefix(), ['Next', 'Later']);
  setNow('2026-10-20T08:30:00');
  same(prefix(), ['Due', 'Later']);
  app.addDoseEvent('daily', 0);
  setNow('2026-10-20T09:00:00');
  assert.equal(app.trackingDoseSchedule('daily')[1].next, true);
  assert.equal(app.trackingDoseSchedule('daily')[0].noted, true);
});
test('a dose is late 30 minutes after its time, not before', () => {
  setNow('2026-10-20T15:00:00');
  start();
  const dose = { noted: false, reminderTime: '08:30' };
  assert.equal(app.trackingDoseLate(dose, new context.Date('2026-10-20T08:59:00')), false);
  assert.equal(app.trackingDoseLate(dose, new context.Date('2026-10-20T09:00:00')), true);
  assert.equal(app.trackingDoseLate({ ...dose, noted: true }, new context.Date('2026-10-20T09:00:00')), false);
  assert.equal(app.trackingDoseLate({ noted: false, reminderTime: '' }, new context.Date('2026-10-20T09:00:00')), false);
});
test('nothing is scheduled before a medication starts, or for an as-needed one', () => {
  setNow('2026-10-20T15:00:00');
  start({ meds: [medication({ startDate: '2026-10-20T09:00:00' }), medication({ id: 'prn', freq: 'prn', slots: [] })] });
  assert.equal(app.medDayStatus('daily', '2026-10-19').expected, 0);
  assert.equal(app.medDayStatus('daily', '2026-10-20').expected, 2);
  same(app.trackingDoseSchedule('prn'), []);
  same(app.missedDoses(7), []);
});
test('catch-up leaves out noted and skipped doses, and keeps days in order', () => {
  setNow('2026-10-20T15:00:00');
  start({ meds: [medication()], doses: {
    '2026-10-19': { daily: [{ slot: 0, at: '2026-10-19T08:30:00' }, { slot: 1, at: '2026-10-19T20:30:00', skipped: true }] },
    '2026-10-18': { daily: [{ slot: 1, at: '2026-10-18T20:30:00' }] } } });
  same(app.missedDoses(3).map(miss => [miss.day, miss.slot]), [['2026-10-17', 0], ['2026-10-17', 1], ['2026-10-18', 0]]);
});
test('a day with every dose noted or skipped is settled, and only noted doses complete it', () => {
  setNow('2026-10-20T15:00:00');
  start({ meds: [medication()], doses: { '2026-10-19': { daily: [{ slot: 0, at: '2026-10-19T08:30:00' }, { slot: 1, at: '2026-10-19T20:30:00', skipped: true }] } } });
  const status = app.medDayStatus('daily', '2026-10-19');
  same([status.noted, status.skipped, status.remaining, status.settled, status.complete], [1, 1, 0, true, false]);
});
test('turning medication tracking off stops catch-up', () => {
  setNow('2026-10-20T15:00:00');
  start({ meds: [medication()], profile: { name: 'Sam', companion: { trackMedications: false, reminders: {} } } });
  same(app.missedDoses(3), []);
});
test('doses from before a medication was added are optional that day: not due, late or missed, but can be noted', () => {
  setNow('2026-10-20T20:05:00');
  start({ meds: [medication({ startDate: '2026-10-20T12:00:00', addedAt: new context.Date('2026-10-20T20:00:00').toISOString() })],
    profile: { name: 'Sam', companion: { trackMedications: true, reminders } } });
  const status = app.medDayStatus('daily', '2026-10-20');
  same([status.expected, status.remaining, status.doses.map(dose => dose.optional)], [1, 1, [true, false]]);
  const schedule = app.trackingDoseSchedule('daily');
  same(schedule.map(dose => dose.timingLabel.split(' · ')[0]), ['Before you added it', 'Next']);
  assert.equal(app.trackingDoseLate(schedule[0]), false);
  same(app.todayActions().visibleTasks.filter(task => task.kind === 'dose').map(task => task.slot), []);
  setNow('2026-10-21T09:00:00');
  same(app.missedDoses(1).map(miss => [miss.day, miss.slot]), [['2026-10-20', 1]]);
  same(app.medDayStatus('daily', '2026-10-21').expected, 2);
  setNow('2026-10-20T20:05:00');
  app.addDoseEvent('daily', 0, new context.Date('2026-10-20T08:40:00'));
  const noted = app.medDayStatus('daily', '2026-10-20');
  same([noted.expected, noted.noted, noted.doses[0].optional], [2, 1, false]);
});
test('a medication added today remembers when; one started earlier, or moved to another day, does not', () => {
  setNow('2026-10-20T20:00:00');
  start({ meds: [] });
  const draft = { name: 'Sample', dose: '10', unit: 'mg', freq: 2, slots: ['Morning', 'Evening'], times: ['08:30', '20:30'], start: '2026-10-20' };
  assert.equal(app.saveMedication(draft), '');
  const added = app.S.meds[0];
  assert.equal(added.addedAt, new context.Date('2026-10-20T20:00:00').toISOString());
  assert.equal(app.applyState(JSON.parse(JSON.stringify(app.S))) && app.S.meds[0].addedAt, added.addedAt);
  setNow('2026-10-20T20:10:00');
  app.saveMedication({ ...draft, id: app.S.meds[0].id, why: 'Kept' });
  assert.equal(app.S.meds[0].addedAt, added.addedAt);
  app.saveMedication({ ...draft, id: app.S.meds[0].id, start: '2026-10-15' });
  assert.equal(app.S.meds[0].addedAt, undefined);
  start({ meds: [] });
  app.saveMedication({ ...draft, start: '2026-10-18' });
  assert.equal(app.S.meds[0].addedAt, undefined);
});
test('a tap that lands after a check-in has closed does nothing', () => {
  const page = vm.createContext({ V: {}, ACT: {}, app: { addEventListener() {} }, document: { addEventListener() {} },
    JOURNAL_TAGS: [], SLEEP_WORDS: [], CHECKIN_PROMPTS: [], $: () => null, $$: () => [] });
  vm.runInContext(source('checkin'), page);
  vm.runInContext('V.flow = null', page);
  const button = { parentNode: {}, dataset: { v: 'Other' }, classList: { toggle() {} }, setAttribute() {} };
  for (const verb of ['fmood', 'fsl', 'fslset', 'fq', 'ftag', 'fhealth', 'fcrskip', 'fnext', 'fsave', 'fback', 'fgo']) {
    assert.doesNotThrow(() => page.ACT[verb](button, {}, '1'), verb);
  }
  assert.doesNotThrow(() => vm.runInContext('fNext(); fSave();', page));
});
test('adherence counts full days and the current run', () => {
  setNow('2026-10-20T15:00:00');
  const full = day => ({ daily: [{ slot: 0, at: day + 'T08:30:00' }, { slot: 1, at: day + 'T20:30:00' }] });
  start({ meds: [medication({ startDate: '2026-10-16T09:00:00' })], doses: {
    '2026-10-16': full('2026-10-16'), '2026-10-18': full('2026-10-18'), '2026-10-19': full('2026-10-19') } });
  const adherence = app.medAdherence('daily', '2026-10-19');
  same([adherence.daysFullyNoted, adherence.daysExpected, adherence.currentRun], [3, 4, 2]);
});

// First-week checklist: only for people who finished setup for the first time, for 7 days, ticking from real data.
test('first-week checklist: never for people who started before it existed', () => {
  setNow('2026-03-10T09:00:00'); start();
  assert.equal(app.firstWeekChecklist(), null);
  app.startFirstWeek();   // already onboarded: no checklist is created
  assert.equal(app.firstWeekChecklist(), null);
});
test('first-week checklist: starts at first setup, ticks from check-ins, moments and doses', () => {
  setNow('2026-03-10T09:00:00'); start({ onboarded: false });
  app.startFirstWeek();
  same(app.S.firstWeek, { since: '2026-03-10', dismissed: false });
  same(app.firstWeekChecklist(), { checkin: false, moment: false });
  app.S.journal['2026-03-10'] = { checkins: { morning: { mood: 3 } } };
  same(app.firstWeekChecklist(), { checkin: true, moment: false });
  app.S.slips.push(slip('2026-03-10T09:30:00', { vice: 'smoking' }));
  assert.equal(app.firstWeekChecklist(), null);   // both done: gone
});
test('first-week checklist: a skipped dose is not a first dose; a taken one is', () => {
  setNow('2026-03-10T09:00:00'); start({ onboarded: false, meds: [medication()] });
  app.startFirstWeek();
  app.S.journal['2026-03-10'] = { checkins: { morning: { mood: 3 } } };
  app.S.doses['2026-03-10'] = { daily: [{ slot: 0, at: '2026-03-10T09:00:00.000Z', skipped: true }] };
  same(app.firstWeekChecklist(), { checkin: true, moment: false });
  app.S.doses['2026-03-10'].daily.push({ slot: 1, at: '2026-03-10T10:00:00.000Z' });
  assert.equal(app.firstWeekChecklist(), null);
});
test('first-week checklist: gone after 7 days, or once closed, and a later setup does not bring it back', () => {
  setNow('2026-03-10T09:00:00'); start({ onboarded: false });
  app.startFirstWeek();
  setNow('2026-03-16T23:00:00'); assert.ok(app.firstWeekChecklist());      // day 7 of 7 (six days later)
  setNow('2026-03-17T00:30:00'); assert.equal(app.firstWeekChecklist(), null);
  setNow('2026-03-11T09:00:00'); assert.ok(app.firstWeekChecklist());
  app.S.firstWeek.dismissed = true; assert.equal(app.firstWeekChecklist(), null);
  app.S.onboarded = true; app.startFirstWeek(); assert.equal(app.S.firstWeek.dismissed, true);
});

// Gentle return note: today is a return day when the last day with anything logged before it was 3 or more days ago.
test('return day: not for a new person, or after one or two quiet days', () => {
  setNow('2026-03-10T09:00:00'); start();
  assert.equal(app.returnDay(), null);                                    // nothing ever logged
  app.S.slips.push(slip('2026-03-08T09:00:00'));
  assert.equal(app.returnDay(), null);                                    // two days ago
  app.S.slips.push(slip('2026-03-07T09:00:00'));
  assert.equal(app.returnDay(), null);                                    // the most recent is still 2 days ago
});
test('return day: 3 or more quiet days, quiet until something is logged today', () => {
  setNow('2026-03-10T09:00:00'); start({ slips: [slip('2026-03-07T09:00:00')] });
  same(app.returnDay(), { prior: '2026-03-07', quiet: true });
  app.S.cravings.push({ id: 'c', vice: 'smoking', at: '2026-03-10T09:30:00', resisted: true });
  same(app.returnDay(), { prior: '2026-03-07', quiet: false });           // still the return day, but the note has done its job
  setNow('2026-03-11T09:00:00');
  assert.equal(app.returnDay(), null);                                    // yesterday had activity
});
test('return day: a skipped dose, or doses never taken, are not activity; a mood or a taken dose is', () => {
  setNow('2026-03-10T09:00:00');
  start({ meds: [medication()], doses: { '2026-03-09': { daily: [{ slot: 0, at: '2026-03-09T09:00:00.000Z', skipped: true }] }, '2026-03-02': { daily: [{ slot: 0, at: '2026-03-02T09:00:00.000Z' }] } } });
  same(app.returnDay(), { prior: '2026-03-02', quiet: true });
  app.S.journal['2026-03-06'] = { mood: 3 };
  same(app.returnDay(), { prior: '2026-03-06', quiet: true });
});

// Note for tomorrow: last evening's optional line, until closed.
test('note for tomorrow: shows the next day from last evening, once, and only that evening', () => {
  setNow('2026-03-10T21:00:00'); start({ journal: { '2026-03-10': { checkins: { evening: { mood: 3, noteForTomorrow: ' Go easy ' } } } } });
  assert.equal(app.noteForTomorrow(), null);                              // same evening: not yet
  setNow('2026-03-11T08:00:00'); same(app.noteForTomorrow(), { day: '2026-03-10', text: 'Go easy' });
  app.S.journal['2026-03-10'].checkins.evening.noteForTomorrowSeen = true;
  assert.equal(app.noteForTomorrow(), null);                              // closed
  setNow('2026-03-12T08:00:00'); app.S.journal['2026-03-10'].checkins.evening.noteForTomorrowSeen = false;
  assert.equal(app.noteForTomorrow(), null);                              // two days on: it was for the morning after
});
test('note for tomorrow: ignores other check-ins and empty notes', () => {
  setNow('2026-03-11T08:00:00');
  start({ journal: { '2026-03-10': { checkins: { afternoon: { mood: 3, noteForTomorrow: 'x' }, evening: { mood: 3, noteForTomorrow: '   ' } } } } });
  assert.equal(app.noteForTomorrow(), null);
});

// Running-low note: pills left as of a moment, less one dose's pills for each dose noted since.
const supplied = (left, over = {}) => medication({ id: 'rx', freq: 2, supply: { left, perDose: 1, asOf: '2026-03-10T08:00:00.000Z' }, ...over });
test('pill supply counts down by pills per dose as doses are noted taken', () => {
  setNow('2026-03-12T09:00:00'); start({ meds: [supplied(20, { supply: { left: 20, perDose: 2, asOf: '2026-03-10T08:00:00.000Z' } })],
    doses: { '2026-03-10': { rx: [{ slot: 0, at: '2026-03-10T09:00:00.000Z' }, { slot: 1, at: '2026-03-10T20:00:00.000Z' }] },
      '2026-03-11': { rx: [{ slot: 0, at: '2026-03-11T09:00:00.000Z', skipped: true }] } } });
  assert.equal(app.supplyLeft(app.S.meds[0]), 16);                       // two taken at 2 pills each; the skipped one is not counted
});
test('pill supply ignores doses noted from before the count, and never goes below zero', () => {
  setNow('2026-03-12T09:00:00'); start({ meds: [supplied(1)], doses: { '2026-03-09': { rx: [{ slot: 0, at: '2026-03-09T09:00:00.000Z' }] },
    '2026-03-11': { rx: [{ slot: 0, at: '2026-03-11T09:00:00.000Z' }, { slot: 1, at: '2026-03-11T20:00:00.000Z' }] } } });
  assert.equal(app.supplyLeft(app.S.meds[0]), 0);
});
test('running low: about a week at the scheduled rate, only for scheduled active medications', () => {
  setNow('2026-03-12T09:00:00');
  start({ meds: [supplied(14)] });  same(app.runningLow(app.S.meds[0]), { left: 14, daysLeft: 7 });   // 2 a day: 7 days
  start({ meds: [supplied(15)] });  assert.equal(app.runningLow(app.S.meds[0]), null);                // 7.5 days: not yet
  start({ meds: [supplied(3)] });   same(app.runningLow(app.S.meds[0]), { left: 3, daysLeft: 1 });
  start({ meds: [supplied(1)] });   same(app.runningLow(app.S.meds[0]), { left: 1, daysLeft: 0 });
  start({ meds: [supplied(0)] });   same(app.runningLow(app.S.meds[0]), { left: 0, daysLeft: 0 });
  start({ meds: [supplied(3, { active: false })] });  assert.equal(app.runningLow(app.S.meds[0]), null);
  start({ meds: [supplied(3, { freq: 'prn', slots: [] })] }); assert.equal(app.runningLow(app.S.meds[0]), null);
  start({ meds: [medication({ id: 'rx' })] }); assert.equal(app.runningLow(app.S.meds[0]), null);     // no count: off
});
test('saving a medication keeps the count from the number given, and clearing it turns the note off', () => {
  setNow('2026-03-12T09:00:00'); start({ meds: [] });
  const draft = { id: '', name: 'Sample', dose: '10', unit: 'mg', freq: 2, slots: ['Morning', 'Evening'], times: ['09:00', '21:00'], limit: '', start: '2026-03-12', why: '', backfill: false, left: '12', perDose: '' };
  assert.equal(app.saveMedication(draft), '');
  const saved = app.S.meds[0];
  same({ left: saved.supply.left, perDose: saved.supply.perDose }, { left: 12, perDose: 1 });
  assert.equal(app.saveMedication({ ...draft, id: saved.id, left: '' }), '');
  assert.equal(app.S.meds.find(m => m.id === saved.id).supply, undefined);
  assert.match(app.saveMedication({ ...draft, id: saved.id, left: 'lots' }), /pills left/);
});

test('a changed weekly limit keeps counting the week from when the plan began', () => {
  setNow('2026-11-09T09:00:00');
  start({ vices: smoking({ mode: 'reduce', at: '2026-10-01T09:00:00', target: 20, per: 'week' }),
    slips: ['2026-11-04T10:00:00', '2026-11-06T10:00:00', '2026-11-08T10:00:00'].map(at => slip(at, { amount: 6 })) });
  app.S.vices.smoking.phases.push({ mode: 'reduce', at: '2026-11-09T08:00:00', target: 15, per: 'week' });
  const now = app.limitStatus('smoking');
  same([now.target, now.used, now.within], [15, 18, false]);
});
test('a limit set or changed this afternoon applies to today; a quit plan begun this afternoon waits for tomorrow', () => {
  setNow('2026-11-09T15:00:00');                                          // a Monday
  start({ vices: smoking({ mode: 'reduce', at: '2026-11-09T14:00:00', target: 3, days: [1, 3, 5] }) });
  same([app.limitStatus('smoking').mode, app.limitStatus('smoking').allowedToday, app.limitStatus('smoking').target], ['reduce', true, 3]);
  start({ vices: smoking({ mode: 'quit', at: '2026-10-01T09:00:00' }) });
  app.S.vices.smoking.phases.push({ mode: 'reduce', at: '2026-11-09T14:30:00', target: 20, per: 'week' });
  same([app.limitStatus('smoking').mode, app.limitStatus('smoking').per], ['reduce', 'week']);
  start({ vices: smoking({ mode: 'reduce', at: '2026-10-01T09:00:00', target: 5 }), slips: [slip('2026-11-09T09:00:00')] });
  app.S.vices.smoking.phases.push({ mode: 'quit', at: '2026-11-09T14:30:00' });
  same([app.limitStatus('smoking').mode, app.limitStatus('smoking').within], ['reduce', true]);
  // a past day before any plan reads the plan first set that afternoon
  setNow('2026-11-10T09:00:00');
  start({ vices: smoking({ mode: 'reduce', at: '2026-11-09T14:00:00', target: 3, days: [1, 3, 5] }) });
  same([app.limitStatus('smoking', '2026-11-09').mode, app.limitStatus('smoking', '2026-11-09').allowedToday], ['reduce', true]);
});
test('a change to a different medication keeps the doses already noted: the new one starts today with today\'s doses on it', () => {
  setNow('2026-11-09T12:00:00');
  const doses = {};
  for (let d = 1; d <= 8; d++) doses['2026-11-0' + d] = { daily: [{ slot: 0, at: '2026-11-0' + d + 'T08:00:00' }, { slot: 1, at: '2026-11-0' + d + 'T20:00:00' }] };
  doses['2026-11-09'] = { daily: [{ slot: 0, at: '2026-11-09T08:00:00' }] };
  start({ meds: [medication({ startDate: '2026-11-01T12:00:00' })], doses,
    profile: { name: 'Sam', companion: { trackMedications: true, reminders: { 'daily:0': { time: '08:00' }, 'daily:1': { time: '20:00' } } } } });
  const draft = { id: 'daily', name: 'Sample', dose: '20', unit: 'mg', freq: 2, slots: ['Morning', 'Evening'], times: ['08:00', '20:00'], start: '2026-11-01', change: 'other' };
  assert.equal(app.saveMedication(draft), '');
  const copy = app.S.meds.find(m => m.active);
  assert.notEqual(copy.id, 'daily');
  assert.equal(app.dateKey(copy.startDate), '2026-11-09');
  same(app.medDayStatus(copy, '2026-11-09').doses.map(d => d.noted), [true, false]);
  assert.equal(app.missedDoses().length, 0);
  assert.equal(app.S.doses['2026-11-08'].daily.length, 2);                // earlier days stay with the old schedule
});
test('saving a medication without changing its pill count keeps counting from when the count was set', () => {
  setNow('2026-03-12T09:00:00');
  start({ meds: [supplied(20)] });
  const draft = { id: 'rx', name: 'Sample', dose: '10', unit: 'mg', freq: 2, slots: ['Morning', 'Evening'], times: ['08:00', '20:00'], start: '2026-01-01', why: 'A note', left: String(app.supplyLeft(app.S.meds[0])), perDose: '1' };
  assert.equal(app.saveMedication(draft), '');
  app.addDoseEvent('rx', 1, new context.Date('2026-03-11T20:00:00'));     // yesterday evening, noted late
  assert.equal(app.supplyLeft(app.S.meds.find(m => m.id === 'rx')), 19);
});
test('a quit day ahead and its ease-in steps keep their days when opened in another time zone', () => {
  const home = process.env.TZ;
  const days = () => app.S.vices.smoking.phases.map(phase => [phase.mode, app.dateKey(phase.at)]);
  const want = [['reduce', '2026-11-09'], ['reduce', '2026-11-16'], ['quit', '2026-11-20']];
  try {
    for (const [from, to] of [['America/New_York', 'America/Los_Angeles'], ['Asia/Tokyo', 'Europe/London'], ['Europe/London', 'Asia/Tokyo']]) {
      process.env.TZ = from;
      setNow('2026-11-09T09:00:00');
      start({ vices: smoking({ mode: 'reduce', at: '2026-10-01T09:00:00', target: 8 }) });
      assert.equal(app.setQuitPlan('smoking', { start: '2026-11-20', ease: true, from: 10 }), '');
      const saved = JSON.parse(JSON.stringify(app.migrate(JSON.parse(JSON.stringify(app.S)))));
      same(days().slice(1), want);
      process.env.TZ = to;
      setNow('2026-11-09T09:00:00');
      app.applyState(JSON.parse(JSON.stringify(saved)));
      same(days().slice(1), want);
      assert.equal(app.vicePlan('smoking').at, new context.Date(2026, 10, 20).toISOString());
      // still a day ahead after another save and load there
      app.applyState(JSON.parse(JSON.stringify(app.migrate(JSON.parse(JSON.stringify(app.S))))));
      same(days().slice(1), want);
    }
  } finally {
    if (home === undefined) delete process.env.TZ; else process.env.TZ = home;
  }
});
test('a quit day moved to today or earlier, or a plan start date, is a moment again, not a day', () => {
  setNow('2026-11-09T09:00:00');
  start({ vices: smoking({ mode: 'reduce', at: '2026-10-01T09:00:00', target: 8 }) });
  assert.equal(app.setQuitPlan('smoking', { start: '2026-11-20' }), '');
  assert.equal(app.vicePlan('smoking').day, '2026-11-20');
  assert.equal(app.setQuitPlan('smoking', { start: '2026-11-08' }), '');
  assert.equal(app.vicePlan('smoking').day, undefined);
  assert.equal(app.dateKey(app.vicePlan('smoking').at), '2026-11-08');
});

// Insights "Day by day": one bar per day for one habit.
const WEEK = ['2026-11-06', '2026-11-07', '2026-11-08', '2026-11-09', '2026-11-10', '2026-11-11', '2026-11-12'];
const drinking = (...phases) => ({ drinking: { enabled: true, perDay: 4, costPerDay: 10, phases } });
const drink = (at, over = {}) => slip(at, { vice: 'drinking', ...over });
const bar = (daily, key) => daily.bars.find(entry => entry.day === key);
test('day by day: a daily limit sits on each bar', () => {
  setNow('2026-11-12T15:00:00');
  start({ vices: drinking({ mode: 'reduce', at: '2026-11-01T09:00:00', target: 2 }), slips: [drink('2026-11-10T19:00:00', { amount: 3 })] });
  const daily = app.insightsDaily('drinking', WEEK);
  same(daily.bars.map(entry => entry.day), WEEK);
  same(bar(daily, '2026-11-10'), { day: '2026-11-10', used: 3, limit: 2, rest: false, before: false, weekly: false });
  assert.equal(daily.weekly, 'none');
  assert.equal(daily.average, 3 / 7);
});
test('day by day: a limit changed mid-week shows each day its own limit', () => {
  setNow('2026-11-12T15:00:00');
  start({ vices: drinking({ mode: 'reduce', at: '2026-11-01T09:00:00', target: 3 }, { mode: 'reduce', at: '2026-11-09T08:00:00', target: 1 }) });
  const daily = app.insightsDaily('drinking', WEEK);
  assert.equal(bar(daily, '2026-11-08').limit, 3);
  assert.equal(bar(daily, '2026-11-09').limit, 1);
});
test('day by day: a rest day of a some-days plan has no limit mark', () => {
  setNow('2026-11-12T15:00:00');
  start({ vices: drinking({ mode: 'reduce', at: '2026-11-01T09:00:00', target: 2, days: [1, 3, 5] }) });
  const daily = app.insightsDaily('drinking', WEEK);
  same([bar(daily, '2026-11-10').limit, bar(daily, '2026-11-10').rest], [null, true]);   // a Tuesday
  same([bar(daily, '2026-11-11').limit, bar(daily, '2026-11-11').rest], [2, false]);     // a Wednesday
});
test('day by day: a weekly range has no daily marks', () => {
  setNow('2026-11-12T15:00:00');
  start({ vices: drinking({ mode: 'reduce', at: '2026-11-01T09:00:00', target: 10, per: 'week' }), slips: [drink('2026-11-10T19:00:00', { amount: 2 })] });
  const daily = app.insightsDaily('drinking', WEEK);
  assert.ok(daily.bars.every(entry => entry.limit === null && entry.weekly === true && entry.rest === false));
  same([bar(daily, '2026-11-10').used, bar(daily, '2026-11-11').used], [2, 0]);     // the day's amount, not the week's
  assert.equal(daily.weekly, 'all');
});
test('day by day: weekly then daily is mixed', () => {
  setNow('2026-11-12T15:00:00');
  start({ vices: drinking({ mode: 'reduce', at: '2026-11-01T09:00:00', target: 10, per: 'week' }, { mode: 'reduce', at: '2026-11-09T08:00:00', target: 2 }) });
  const daily = app.insightsDaily('drinking', WEEK);
  assert.equal(daily.weekly, 'some');
  same([bar(daily, '2026-11-08').weekly, bar(daily, '2026-11-09').weekly, bar(daily, '2026-11-09').limit], [true, false, 2]);
});
test('day by day: just track has no limits', () => {
  setNow('2026-11-12T15:00:00');
  start({ vices: drinking({ mode: 'track', at: '2026-11-01T09:00:00', target: 0 }), slips: [drink('2026-11-11T19:00:00', { amount: 2 })] });
  const daily = app.insightsDaily('drinking', WEEK);
  assert.ok(daily.bars.every(entry => entry.limit === null && entry.rest === false && entry.weekly === false && entry.before === false));
  assert.equal(bar(daily, '2026-11-11').used, 2);
  assert.equal(daily.weekly, 'none');
});
test('day by day: quit shows a moment with no limit', () => {
  setNow('2026-11-12T15:00:00');
  start({ vices: smoking({ mode: 'quit', at: '2026-11-01T09:00:00', target: 0 }), slips: [slip('2026-11-11T10:00:00')] });
  const daily = app.insightsDaily('smoking', WEEK);
  same([bar(daily, '2026-11-11').used, bar(daily, '2026-11-11').limit], [1, null]);
  assert.ok(daily.bars.every(entry => entry.limit === null && !entry.rest));
});
test('day by day: days before setup are empty slots, left out of the average', () => {
  setNow('2026-11-12T15:00:00');
  start({ firstWeek: { since: '2026-11-10', dismissed: false }, vices: drinking({ mode: 'reduce', at: '2026-11-01T09:00:00', target: 2 }),
    slips: [drink('2026-11-11T19:00:00', { amount: 3 })] });
  const daily = app.insightsDaily('drinking', WEEK);
  same(daily.bars.map(entry => entry.before), [true, true, true, true, false, false, false]);
  assert.equal(daily.average, 1);
});
test('day by day: days before a habit was turned on are empty slots', () => {
  setNow('2026-11-12T15:00:00');
  start({ vices: drinking({ mode: 'reduce', at: '2026-11-09T09:00:00', target: 2 }) });
  const daily = app.insightsDaily('drinking', WEEK);
  same(daily.bars.map(entry => entry.before), [true, true, true, false, false, false, false]);
});
test('day by day: a quit day still ahead shows what was noted, from the day Reclaim was set up', () => {
  setNow('2026-11-12T15:00:00');
  start({ createdAt: '2026-11-09T10:00:00', vices: drinking({ mode: 'quit', at: '2026-11-16T09:00:00', target: 0 }),
    slips: [drink('2026-11-11T19:00:00', { amount: 3 })] });
  const daily = app.insightsDaily('drinking', WEEK);
  same(daily.bars.map(entry => entry.before), [true, true, true, false, false, false, false]);
  same([bar(daily, '2026-11-11').used, bar(daily, '2026-11-11').limit], [3, null]);
  assert.equal(daily.average, 3 / 4);
});
test('day by day: nothing noted averages zero', () => {
  setNow('2026-11-12T15:00:00');
  start({ vices: drinking({ mode: 'track', at: '2026-11-01T09:00:00', target: 0 }) });
  const daily = app.insightsDaily('drinking', WEEK);
  assert.equal(daily.average, 0);
  assert.ok(daily.bars.every(entry => entry.used === 0));
  start({ firstWeek: { since: '2026-11-13', dismissed: false }, vices: drinking({ mode: 'track', at: '2026-11-01T09:00:00', target: 0 }) });
  assert.equal(app.insightsDaily('drinking', WEEK).average, null);
});
test('money under 100 shows cents, 100 and up whole', () => {
  const money = (amount, currency, locale) => { start({ profile: { name: 'Sam', currency, companion: { trackMedications: true, reminders: {} } } }); return app.fmtMoney(amount, locale).replace(/\u00a0|\u202f/g, ' '); };
  same([8.47, 25, 99.99, 99.996, 100, 1240.5, -3].map(amount => money(amount, 'USD', 'en-US')), ['$8.47', '$25.00', '$99.99', '$100.00', '$100', '$1,241', '$0.00']);
  assert.equal(money(8.5, 'EUR', 'en-US'), '€8.50');
  assert.equal(money(8.5, 'EUR', 'de-DE'), '8,50 €');
});

const oldVersion = (over = {}) => ({ until: '2026-02-01', name: 'Sample', catalogId: '', dose: 150, unit: 'mg', freq: 1, slots: ['Morning'], ...over });
test('a medication without changes has one version', () => {
  same(app.medVersions(medication()), [{ name: 'Sample', catalogId: '', dose: 10, unit: 'mg', freq: 2, slots: ['Morning', 'Evening'], from: '2026-01-01', until: '' }]);
});
test('each day reads the version in effect', () => {
  const m = medication({ dose: 300, freq: 2, changes: [oldVersion()] });
  assert.equal(app.medVersion(m, '2026-01-31').dose, 150);
  assert.equal(app.medVersion(m, '2026-02-01').dose, 300);
  assert.equal(app.medVersion(m, '2026-02-01').from, '2026-02-01');
  assert.equal(app.medVersion(m, '2026-01-31').from, '2026-01-01');
  assert.equal(app.medVersion(m, '2026-01-31').until, '2026-02-01');
});
test('a malformed changes list is dropped and the medication kept', () => {
  const bad = [
    [{ until: 'nope', dose: 1 }],
    [oldVersion({ until: '2026-03-01' }), oldVersion({ until: '2026-02-01' })],
    [oldVersion({ until: '2026-02-01' }), oldVersion({ until: '2026-02-01' })],
    [oldVersion({ until: '2026-02-30' })],
    [oldVersion({ unit: 'bottles' })],
    [oldVersion({ freq: 7 })],
    [oldVersion({ dose: 'lots' })],
    [oldVersion({ slots: 'Morning' })]
  ];
  for (const changes of bad) {
    start({ meds: [medication({ changes })] });
    assert.equal(app.S.meds.length, 1);
    assert.equal(app.S.meds[0].changes, undefined);
  }
  start({ meds: [medication({ changes: [] })] });
  assert.equal(app.S.meds[0].changes, undefined);
});
test('a good changes list survives load', () => {
  const changes = [oldVersion({ until: '2026-02-01' }), oldVersion({ until: '2026-03-01', dose: 200, freq: 'prn', slots: [] })];
  start({ meds: [medication({ changes })] });
  same(app.S.meds[0].changes, changes);
  const copy = JSON.parse(JSON.stringify(app.S));
  app.applyState(copy);
  same(app.S.meds[0].changes, changes);
});

test('a change saved in one time zone keeps its history when opened in another', () => {
  const zone = process.env.TZ;
  try {
    process.env.TZ = 'America/New_York';
    setNow('2026-11-09T12:00:00');
    start({ meds: [medication({ startDate: new context.Date('2026-11-01T12:00:00').toISOString(), changes: [oldVersion({ until: '2026-11-02' })] })] });
    const saved = JSON.stringify(app.S);
    process.env.TZ = 'Asia/Tokyo';
    app.applyState(JSON.parse(saved));
    const m = app.S.meds[0];
    same(m.changes, [oldVersion({ until: '2026-11-02' })]);
    assert.equal(app.medVersion(m, '2026-11-05').dose, 10);
    assert.equal(app.medVersion(m, '2026-11-01').dose, 150);
    same(app.medVersions(m).map(v => [v.dose, v.until]), [[150, '2026-11-02'], [10, '']]);
    assert.equal(app.medVersions(m)[0].from, '2026-11-01');   // the start day is Nov 2 in Tokyo; the first version still ends after it starts
    assert.equal(app.medVersions(m)[0].until, '2026-11-02');
  } finally {
    if (zone === undefined) delete process.env.TZ; else process.env.TZ = zone;
  }
});
test('a first version that ends before the start day still starts before it ends', () => {
  const m = medication({ startDate: '2026-03-10T12:00:00', changes: [oldVersion({ until: '2026-03-05' })] });
  assert.equal(app.medVersions(m)[0].from, '2026-03-04');
  assert.equal(app.medVersions(m)[0].until, '2026-03-05');
  assert.equal(app.medVersions(m)[1].from, '2026-03-05');
});

// A once-a-day medication at 150 mg until Feb 1, twice a day at 300 mg from then on; the morning dose noted every day of January.
const changed = (over = {}) => medication({ dose: 300, startDate: '2026-01-01T09:00:00', changes: [oldVersion()], ...over });
const januaryNotes = () => Object.fromEntries(Array.from({ length: 31 }, (_, i) => ['2026-01-' + String(i + 1).padStart(2, '0'), { daily: [{ slot: 0, at: '2026-01-' + String(i + 1).padStart(2, '0') + 'T08:00:00' }] }]));
test('days before a change are judged by the old schedule', () => {
  setNow('2026-02-10T12:00:00'); start({ meds: [changed()], doses: januaryNotes() });
  const old = app.medDayStatus(app.S.meds[0], '2026-01-15');
  assert.equal(old.expected, 1); assert.equal(old.complete, true);
  assert.equal(app.medDayStatus(app.S.meds[0], '2026-02-02').expected, 2);
});
test('a change does not break the run or adherence', () => {
  setNow('2026-02-04T12:00:00');
  const doses = januaryNotes();
  ['01', '02', '03'].forEach(d => { doses['2026-02-' + d] = { daily: [{ slot: 0, at: '2026-02-' + d + 'T08:00:00' }, { slot: 1, at: '2026-02-' + d + 'T20:00:00' }] }; });
  start({ meds: [changed()], doses });
  const a = app.medAdherence(app.S.meds[0], '2026-02-03');
  assert.equal(a.currentRun, 34); assert.equal(a.daysFullyNoted, 34); assert.equal(a.daysExpected, 34);
  assert.equal(a.runStartedAt, '2026-01-01');
});
test('catch-up after a change lists only that day\'s doses', () => {
  setNow('2026-02-10T12:00:00');
  const doses = januaryNotes(); delete doses['2026-01-20'];
  start({ meds: [changed()], doses });
  const missed = app.missedDoses(30).filter(m => m.day === '2026-01-20');
  same(missed.map(m => [m.slot, m.label]), [[0, 'Morning']]);
});
test('a note outside its day\'s version is kept but not counted', () => {
  setNow('2026-02-10T12:00:00');
  start({ meds: [changed()], doses: { '2026-01-10': { daily: [{ slot: 1, at: '2026-01-10T20:00:00' }] } } });
  assert.equal(app.S.doses['2026-01-10'].daily.length, 1);
  let st = app.medDayStatus(app.S.meds[0], '2026-01-10');
  assert.equal(st.noted, 0); assert.equal(st.expected, 1);
  start({ meds: [changed()], doses: { '2026-01-10': { daily: [{ slot: 0, at: '2026-01-10T08:00:00' }, { slot: 1, at: '2026-01-10T20:00:00' }] } } });
  st = app.medDayStatus(app.S.meds[0], '2026-01-10');
  assert.equal(st.noted, 1);
});
test('scheduled to as-needed: past days still expected, later days not', () => {
  setNow('2026-02-10T12:00:00');
  start({ meds: [medication({ freq: 'prn', slots: [], dose: 5, changes: [oldVersion({ freq: 2, slots: ['Morning', 'Evening'], dose: 10 })] })], doses: {} });
  const m = app.S.meds[0];
  assert.equal(app.medDayStatus(m, '2026-01-15').expected, 2);
  assert.equal(app.medDayStatus(m, '2026-02-02').expected, 0);
  assert.equal(app.medDayStatus(m, '2026-02-02').prn, true);
  assert.equal(app.medAdherence(m, '2026-02-10').daysExpected, 31);
});
test('a past day\'s title shows that day\'s dose', () => {
  setNow('2026-02-10T12:00:00'); start({ meds: [changed({ name: 'Sample' })] });
  const m = app.S.meds[0];
  assert.equal(app.medTitle(m, '2026-01-10'), 'Sample · 150 mg');
  assert.equal(app.medTitle(m, '2026-02-10'), 'Sample · 300 mg');
  assert.equal(app.medTitle(m), 'Sample · 300 mg');
});
test('the Journal shows the dose of the day it lists', () => {
  setNow('2026-02-10T12:00:00');
  start({ meds: [changed()], doses: { '2026-01-10': { daily: [{ slot: 0, at: '2026-01-10T08:00:00' }] } } });
  assert.equal(app.journalDayEvents('2026-01-10')[0].text, 'Sample · 150 mg');
  assert.equal(app.dayMeds('2026-01-10')[0].title, 'Sample · 150 mg');
  assert.equal(app.dayMeds('2026-02-10')[0].title, 'Sample · 300 mg');
  assert.equal(app.journalDoseNoted('2026-01-10'), true);
});

// Saving a change to a medication that already has dose notes: a new dose or schedule, a fix, or a different medication.
const noted = (days, over = {}) => Object.fromEntries(days.map(d => [d, { daily: [{ slot: 0, at: d + 'T08:00:00' }, { slot: 1, at: d + 'T20:00:00' }], ...over }]));
const editDraft = (over = {}) => ({ id: 'daily', name: 'Sample', dose: '10', unit: 'mg', freq: 2, slots: ['Morning', 'Evening'], times: ['08:00', '20:00'], start: '2026-11-01', ...over });
const startNoted = (med = {}, doses = noted(['2026-11-05', '2026-11-06'])) => {
  setNow('2026-11-09T12:00:00');
  start({ meds: [medication({ startDate: '2026-11-01T12:00:00', ...med })], doses });
};
test('the change question comes up only for a noted medication whose name, dose, unit or schedule changed', () => {
  startNoted();
  assert.equal(app.medChangeAsked(editDraft()), false);
  assert.equal(app.medChangeAsked(editDraft({ why: 'A note', slots: ['Early', 'Late'], times: ['07:00', '19:00'] })), false);
  assert.equal(app.medChangeAsked(editDraft({ start: '2026-10-20' })), false);   // a start date alone is a correction
  assert.equal(app.medChangeAsked(editDraft({ dose: '20' })), true);
  assert.equal(app.medChangeAsked(editDraft({ unit: 'mcg' })), true);
  assert.equal(app.medChangeAsked(editDraft({ freq: 'prn' })), true);
  assert.equal(app.medChangeAsked(editDraft({ name: 'Other' })), true);
  assert.equal(app.medChangeAsked({ ...editDraft({ dose: '20' }), id: '' }), false);
  startNoted({}, {});
  assert.equal(app.medChangeAsked(editDraft({ dose: '20' })), false);
});
test('medicationDraftError matches saveMedication field errors', () => {
  startNoted();
  const bad = [{ name: '' }, { dose: 'abc' }, { unit: 'zz' }, { left: '5', perDose: '0' }, { slots: ['x'.repeat(21), 'Evening'] }, { id: 'gone' }];
  for (const over of bad) {
    const d = editDraft(over);
    const msg = app.medicationDraftError(d);
    assert.notEqual(msg, '');
    assert.equal(msg, app.saveMedication(d));
  }
  const ok = editDraft({ dose: '20' });
  const before = JSON.stringify([app.S.meds, app.S.doses]);
  assert.equal(app.medicationDraftError(ok), '');
  assert.equal(JSON.stringify([app.S.meds, app.S.doses]), before);
});
test('a name change defaults to a different medication; anything else to a new dose', () => {
  startNoted();
  assert.equal(app.medChangeDefault(editDraft({ dose: '20' })), 'dose');
  assert.equal(app.medChangeDefault(editDraft({ name: 'Other', dose: '20' })), 'other');
});
test('a new dose keeps the same medication and remembers the old one up to the day it changed', () => {
  startNoted();
  const before = JSON.stringify(app.S.doses);
  assert.equal(app.saveMedication(editDraft({ dose: '20', freq: 1, slots: ['Morning'], times: ['08:00'] })), '');
  assert.equal(app.S.meds.length, 1);
  const m = app.S.meds[0];
  same([m.id, m.dose, m.freq, m.slots, app.dateKey(m.startDate)], ['daily', 20, 1, ['Morning'], '2026-11-01']);
  same(m.changes, [{ until: '2026-11-09', name: 'Sample', catalogId: '', dose: 10, unit: 'mg', freq: 2, slots: ['Morning', 'Evening'] }]);
  assert.equal(JSON.stringify(app.S.doses), before);
  assert.equal(app.medVersion(m, '2026-11-06').dose, 10);
});
test('a new dose can start on an earlier day, but not before the current one began or in the future', () => {
  startNoted();
  assert.equal(app.medChangeEarliest(app.S.meds[0]), '2026-11-02');
  assert.match(app.saveMedication(editDraft({ dose: '20', changeFrom: '2026-11-01' })), /^Choose a day after /);
  assert.match(app.saveMedication(editDraft({ dose: '20', changeFrom: '2026-11-10' })), /^Choose a day after /);
  assert.equal(app.S.meds[0].changes, undefined);
  assert.equal(app.saveMedication(editDraft({ dose: '20', changeFrom: '2026-11-02' })), '');
  assert.equal(app.S.meds[0].changes[0].until, '2026-11-02');
});
test('a second new dose on the day the current one began rewrites it', () => {
  startNoted({ dose: 20, changes: [oldVersion({ until: '2026-11-09', dose: 10, freq: 2, slots: ['Morning', 'Evening'] })] });
  assert.equal(app.saveMedication(editDraft({ dose: '30' })), '');
  const m = app.S.meds[0];
  same([m.dose, m.changes.length, m.changes[0].dose], [30, 1, 10]);
});
test('a new dose from an earlier day can mark the days since as taken, without touching what was noted', () => {
  startNoted({ freq: 1, slots: ['Morning'] }, {
    '2026-11-06': { daily: [{ slot: 0, at: '2026-11-06T08:00:00' }] },
    '2026-11-07': { daily: [{ slot: 1, at: '2026-11-07T20:00:00', skipped: true }] } });
  const draft = editDraft({ freq: 2, slots: ['Morning', 'Evening'], times: ['08:00', '20:30'], changeFrom: '2026-11-06', changeBackfill: true });
  assert.equal(app.saveMedication(draft), '');
  const slotsOn = d => (app.S.doses[d] && app.S.doses[d].daily || []).map(e => [e.slot, !!e.skipped]);
  same(slotsOn('2026-11-06'), [[0, false], [1, false]]);
  same(slotsOn('2026-11-07'), [[1, true], [0, false]]);
  same(slotsOn('2026-11-08'), [[0, false], [1, false]]);
  same(slotsOn('2026-11-09'), []);
  assert.equal(app.S.doses['2026-11-06'].daily[1].at, new context.Date('2026-11-06T20:30:00').toISOString());
  assert.equal(app.S.doses['2026-11-06'].daily[0].at, '2026-11-06T08:00:00');
});
test('fixing a mistake rewrites the medication and keeps its earlier versions', () => {
  startNoted({ changes: [oldVersion({ until: '2026-11-05' })] });
  assert.equal(app.saveMedication(editDraft({ dose: '15', change: 'fix' })), '');
  const m = app.S.meds[0];
  same([app.S.meds.length, m.id, m.dose, m.changes], [1, 'daily', 15, [oldVersion({ until: '2026-11-05' })]]);
});
test('a different medication archives the old one with its versions and starts a new one without them', () => {
  startNoted({ changes: [oldVersion({ until: '2026-11-05' })] }, { ...noted(['2026-11-06']), '2026-11-09': { daily: [{ slot: 0, at: '2026-11-09T08:00:00' }] } });
  assert.equal(app.saveMedication(editDraft({ name: 'Other', dose: '15' })), '');
  const old = app.S.meds.find(m => m.id === 'daily'), next = app.S.meds.find(m => m.id !== 'daily');
  same([old.active, old.changes.length, next.active, 'changes' in next, app.dateKey(next.startDate)], [false, 1, true, false, '2026-11-09']);
  same(app.S.doses['2026-11-09'][next.id].map(e => e.slot), [0]);
  assert.equal(app.S.doses['2026-11-09'].daily, undefined);
  assert.equal(app.S.doses['2026-11-06'].daily.length, 2);
});
test('moving the start date is a correction, refused where it would pass a change or hide noted doses', () => {
  startNoted({ changes: [oldVersion({ until: '2026-11-05' })] });
  assert.equal(app.saveMedication(editDraft({ start: '2026-11-05' })), 'Choose a start before this medication’s first change.');
  startNoted();
  assert.equal(app.saveMedication(editDraft({ start: '2026-11-06' })), 'Some doses are noted before that day.');
  assert.equal(app.dateKey(app.S.meds[0].startDate), '2026-11-01');
  assert.equal(app.saveMedication(editDraft({ start: '2026-10-20' })), '');
  same([app.S.meds.length, app.S.meds[0].id, app.dateKey(app.S.meds[0].startDate), 'changes' in app.S.meds[0]], [1, 'daily', '2026-10-20', false]);
});
test('a new dose with a new number of pills per dose restarts the count; the same count and pills per dose keep it', () => {
  const asOf = new context.Date('2026-11-02T12:00:00').toISOString();   // after the doses noted on Nov 1, in every zone
  startNoted({ supply: { left: 30, perDose: 1, asOf } }, noted(['2026-11-01']));
  const left = String(app.supplyLeft(app.S.meds[0]));
  assert.equal(left, '30');
  assert.equal(app.saveMedication(editDraft({ dose: '20', left, perDose: '2' })), '');
  let m = app.S.meds[0];
  same([m.id, m.supply.left, m.supply.perDose, m.supply.asOf, m.changes.length], ['daily', 30, 2, new context.Date('2026-11-09T12:00:00').toISOString(), 1]);
  startNoted({ supply: { left: 30, perDose: 1, asOf } }, noted(['2026-11-01']));
  assert.equal(app.saveMedication(editDraft({ dose: '20', left, perDose: '1' })), '');
  m = app.S.meds[0];
  same([m.id, m.supply.left, m.supply.perDose, m.supply.asOf, m.changes.length], ['daily', 30, 1, asOf, 1]);
});

// Undoing the last change, and joining a medication that was split into two before versions existed.
test('undoing the last change brings back the version before it and leaves the dose notes alone', () => {
  startNoted({ dose: 20, freq: 1, slots: ['Morning'], whyThisHelps: 'Kept', supply: { left: 30, perDose: 1, asOf: '2026-11-09T12:00:00' },
    changes: [oldVersion({ until: '2026-11-03', dose: 5, freq: 2, slots: ['Early', 'Late'] }), oldVersion({ until: '2026-11-07', dose: 10, freq: 2, slots: ['Morning', 'Evening'] })] });
  app.S.profile.companion.reminders = { 'daily:0': { time: '08:00', label: 'Morning' } };
  app.S.profile.companion.reminderActions = { 'daily:0': { day: '2026-11-09' } };
  const doses = JSON.stringify(app.S.doses);
  assert.equal(app.undoMedicationChange('daily'), true);
  let m = app.S.meds[0];
  same([m.id, m.dose, m.freq, m.slots, app.dateKey(m.startDate), m.whyThisHelps, m.supply.left, m.changes.length], ['daily', 10, 2, ['Morning', 'Evening'], '2026-11-01', 'Kept', 30, 1]);
  assert.equal(JSON.stringify(app.S.doses), doses);
  assert.equal(app.undoMedicationChange('daily'), true);
  m = app.S.meds[0];
  same([m.dose, m.slots, 'changes' in m], [5, ['Early', 'Late'], false]);
  assert.equal(app.undoMedicationChange('daily'), false);
  assert.equal(app.undoMedicationChange('missing'), false);
});
test('undoing a change to fewer doses drops the dose times past the last one', () => {
  startNoted({ changes: [oldVersion({ until: '2026-11-07' })] });
  app.S.profile.companion.reminders = { 'daily:0': { time: '08:00', label: 'Morning' }, 'daily:1': { time: '20:00', label: 'Evening' } };
  app.S.profile.companion.reminderActions = { 'daily:0': { day: '2026-11-09' }, 'daily:1': { day: '2026-11-09' } };
  assert.equal(app.undoMedicationChange('daily'), true);
  same(Object.keys(app.S.profile.companion.reminders), ['daily:0']);
  same(Object.keys(app.S.profile.companion.reminderActions), ['daily:0']);
});

// A made-up switch: 150 mg once a day from Aug 31 to Sep 30 (archived), then 300 mg from Oct 1.
const daysFrom = (first, last) => { const out = []; for (let d = first; d <= last; d = app.dayOffset(d, 1)) out.push(d); return out; };
const bupropion = (over = {}) => medication({ name: 'Bupropion', dose: 150, freq: 1, slots: ['Morning'], ...over });
const startSwitch = ({ oldLast = '2026-09-30', newStart = '2026-10-01', extra = {} } = {}) => {
  setNow('2026-10-09T12:00:00');
  const doses = {};
  daysFrom('2026-08-31', oldLast).forEach(d => { doses[d] = { old: [{ slot: 0, at: d + 'T09:00:00' }] }; });
  daysFrom(newStart, '2026-10-08').forEach(d => { doses[d] = { ...doses[d], new: [{ slot: 0, at: d + 'T09:30:00' }] }; });
  start({ meds: [bupropion({ id: 'old', startDate: '2026-08-31T12:00:00', active: false }),
    bupropion({ id: 'new', dose: 300, startDate: newStart + 'T12:00:00', whyThisHelps: 'Mood', supply: { left: 20, perDose: 1, asOf: '2026-10-01T12:00:00' } }),
    medication({ id: 'other', name: 'Other', startDate: '2026-10-02T12:00:00' })], doses, ...extra });
};
test('a clear switch can be joined; the copy with the same name comes first', () => {
  startSwitch();
  same(app.medJoinTargets('old').map(m => m.id), ['new', 'other']);
  same(app.medJoinTargets('new'), []);   // only an archived medication joins a later one
  startSwitch({ oldLast: '2026-09-28' });   // three days before the switch: still clear, but four before the other one
  same(app.medJoinTargets('old').map(m => m.id), ['new']);
});
test('a copy archived long before the new one began, or noted after it began, cannot be joined', () => {
  startSwitch({ oldLast: '2026-09-21' });
  same(app.medJoinTargets('old'), []);
  startSwitch({ oldLast: '2026-09-27' });
  same(app.medJoinTargets('old').map(m => m.id), []);
  startSwitch({ oldLast: '2026-10-03' });
  same(app.medJoinTargets('old').map(m => m.id), []);
});
test('joining keeps one medication with the earlier copy as its first version and all the notes', () => {
  startSwitch({ extra: { profile: { name: 'Sam', companion: { trackMedications: true,
    reminders: { 'old:0': { time: '09:00', label: 'Morning' }, 'new:0': { time: '09:30', label: 'Morning' } },
    reminderActions: { 'old:0': { day: '2026-09-30' } },
    appointments: [{ id: 'a1', day: '2026-10-20', meds: [{ id: 'old', note: 'Ask about sleep' }, { id: 'new' }, { id: 'other' }] }] } } } });
  app.S.doses['2026-10-01'].old = [{ slot: 0, at: '2026-10-01T08:00:00' }];   // noted under both on the day of the switch
  app.S.doses['2026-09-30'].new = [{ slot: 0, at: '2026-09-30T07:00:00' }];
  const snap = app.medicationSnapshot(), before = JSON.stringify(app.S);
  assert.equal(app.joinMedication('new', 'old'), false);
  assert.equal(app.joinMedication('old', 'missing'), false);
  assert.equal(app.joinMedication('old', 'new'), true);
  same(app.S.meds.map(m => m.id), ['new', 'other']);
  const m = app.S.meds[0];
  same([m.dose, app.dateKey(m.startDate), m.whyThisHelps, m.supply.left], [300, '2026-08-31', 'Mood', 20]);
  same(m.changes, [{ until: '2026-10-01', name: 'Bupropion', catalogId: '', dose: 150, unit: 'mg', freq: 1, slots: ['Morning'] }]);
  same(app.S.doses['2026-09-15'], { new: [{ slot: 0, at: '2026-09-15T09:00:00' }] });
  same(app.S.doses['2026-09-30'], { new: [{ slot: 0, at: '2026-09-30T07:00:00' }] });
  same(app.S.doses['2026-10-01'], { new: [{ slot: 0, at: '2026-10-01T08:00:00' }] });
  same(app.S.doses['2026-10-02'], { new: [{ slot: 0, at: '2026-10-02T09:30:00' }] });
  assert.equal(app.medVersion(m, '2026-09-15').dose, 150);
  same([app.medDayStatus('new', '2026-09-15').expected, app.medDayStatus('new', '2026-09-15').settled], [1, true]);
  same(Object.keys(app.S.profile.companion.reminders), ['new:0']);
  same(app.S.profile.companion.reminderActions, {});
  same(app.S.profile.companion.appointments[0].meds, [{ id: 'new', note: 'Ask about sleep' }, { id: 'other' }]);
  app.restoreMedicationSnapshot(snap);
  assert.equal(JSON.stringify(app.S), before);
});
test('joining keeps the versions of both copies in order', () => {
  startSwitch();
  app.S.meds[0].changes = [oldVersion({ until: '2026-09-10', name: 'Bupropion', dose: 75 })];
  app.S.meds[1].changes = [oldVersion({ until: '2026-10-05', name: 'Bupropion', dose: 200 })];
  assert.equal(app.joinMedication('old', 'new'), true);
  same(app.S.meds[0].changes.map(c => [c.until, c.dose]), [['2026-09-10', 75], ['2026-10-01', 150], ['2026-10-05', 200]]);
  same(app.medVersions(app.S.meds[0]).map(v => v.from), ['2026-08-31', '2026-09-10', '2026-10-01', '2026-10-05']);
});
test('joining merges the notes an appointment had for both copies and leaves other appointments alone', () => {
  const refs = (one, two) => [{ id: 'old', note: one }, { id: 'new', note: two }];
  startSwitch({ extra: { profile: { name: 'Sam', companion: { trackMedications: true, reminders: {}, reminderActions: {}, appointments: [
    { id: 'a1', day: '2026-10-20', meds: refs('Ask about sleep', 'Ask about the dose') },
    { id: 'a2', day: '2026-10-21', meds: refs('Same', 'Same') },
    { id: 'a3', day: '2026-10-22', meds: [{ id: 'new' }, { id: 'old', note: 'Only here' }] },
    { id: 'a4', day: '2026-10-23', meds: [{ id: 'other', note: 'One' }, { id: 'other', note: 'Two' }] }] } } } });
  assert.equal(app.joinMedication('old', 'new'), true);
  const appts = app.S.profile.companion.appointments;
  same(appts[0].meds, [{ id: 'new', note: 'Ask about sleep; Ask about the dose' }]);
  same(appts[1].meds, [{ id: 'new', note: 'Same' }]);
  same(appts[2].meds, [{ id: 'new', note: 'Only here' }]);
  same(appts[3].meds, [{ id: 'other', note: 'One' }, { id: 'other', note: 'Two' }]);
});
test('the appointment summary counts the scheduled days before a switch to as needed', () => {
  setNow('2026-10-09T12:00:00');
  const doses = {};
  daysFrom('2026-09-09', '2026-10-06').forEach(d => { doses[d] = { b: [{ slot: 0, at: d + 'T08:00:00' }] }; });
  doses['2026-10-08'] = { b: [{ slot: -1, at: '2026-10-08T15:00:00' }] };
  start({ meds: [medication({ id: 'b', name: 'Sample', dose: 5, freq: 'prn', slots: [], startDate: '2026-09-09T12:00:00',
    changes: [oldVersion({ until: '2026-10-07', dose: 5 })] })], doses });
  const row = app.apptMeds({ start: '2026-09-10', end: '2026-10-09', label: 'Last 30 days' }, new Set(['b']))[0];
  same([row.prn, row.plan, row.line], [true, 'As needed', 'All doses taken on 27 of 27 days · 1 dose as needed on 1 day']);
  assert.equal(row.glance, 'Sample 5 mg: all doses on 27 of 27 days · 1 dose as needed on 1 day');
  const recent = app.apptMeds({ start: '2026-10-07', end: '2026-10-09', label: 'x' }, new Set(['b']))[0];
  same([recent.line, recent.glance], ['1 dose on 1 day', 'Sample 5 mg: 1 dose on 1 day']);
  const before = app.apptMeds({ start: '2026-09-10', end: '2026-10-06', label: 'x' }, new Set(['b']))[0];
  assert.equal(before.line, 'All doses taken on 27 of 27 days');
});
test('the medication snapshot leaves appointments out when there are none', () => {
  startSwitch();
  const snap = app.medicationSnapshot();
  app.S.profile.companion.appointments = [{ id: 'a1', day: '2026-10-20' }];
  app.restoreMedicationSnapshot(snap);
  assert.equal('appointments' in app.S.profile.companion, false);
});
test('the appointment summary names a medication change inside the range', () => {
  start({ meds: [medication({ id: 'b', name: 'Bupropion', dose: 300, freq: 1, slots: ['Morning'], startDate: '2026-08-31T12:00:00',
    changes: [oldVersion({ until: '2026-10-01', name: 'Bupropion' })] })], doses: {} });
  setNow('2026-10-09T12:00:00');
  const rows = app.apptMeds({ start: '2026-09-10', end: '2026-10-09', label: 'Last 30 days' }, new Set(['b']));
  same(rows[0].changes, ['Since Oct 1 (was 150 mg once a day for 31 days)']);
  assert.equal(rows[0].title, 'Bupropion 300 mg');
  assert.ok(rows[0].line.startsWith('All doses taken on'), rows[0].line);
  same(app.apptMeds({ start: '2026-10-02', end: '2026-10-09', label: 'x' }, new Set(['b']))[0].changes, []);
});
test('each tap action name belongs to one screen', () => {
  // Screens add their actions to one shared ACT map, so a second file using the same name
  // silently replaces the first. Guided setup wraps the Settings unit and limit actions on purpose.
  const wraps = new Set(['hunit', 'lim']);
  const owners = {};
  for (const file of readdirSync(scripts).filter(f => f.endsWith('.html'))) {
    const text = readFileSync(join(scripts, file), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    // Object.assign(ACT, {…}), or Object.entries({…}).forEach(… ACT[verb] = …) as in the check-in
    for (const block of text.matchAll(/Object\.assign\(ACT,\s*\{|Object\.entries\(\{/g)) {
      let depth = 1, top = '', i = block.index + block[0].length;
      for (; i < text.length && depth > 0; i++) {
        const c = text[i];
        if ('({['.includes(c)) depth++; else if (')}]'.includes(c)) depth--;
        if (depth === 1) top += c;
      }
      if (block[0].startsWith('Object.entries') && !/^\)\.forEach\([^]{0,60}ACT\[/.test(text.slice(i))) continue;
      for (const [, name] of top.matchAll(/(?:^|[,\n])\s*([A-Za-z_$][\w$]*)\s*:/g)) (owners[name] ??= []).push(file);
    }
  }
  assert.ok(owners.mpick && owners.msv && owners.fnext && owners.fgo && owners.mundo, 'the scan finds the actions');
  same(Object.entries(owners).filter(([name, files]) => files.length > 1 && !wraps.has(name)).map(([name, files]) => `${name}: ${files.join(', ')}`), []);
});
