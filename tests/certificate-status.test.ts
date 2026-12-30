import assert from 'node:assert/strict';
import { test } from 'node:test';
import { getDaysRemaining, getDocumentStatus, getToday, getValidityStatus, toCalendarDate } from '../shared/certificate-status.js';
import { planImport } from '../server/excel-import.js';

const today = '2026-12-30';
const cases = [
  { name: 'expired yesterday', expiry: '2026-12-29T00:00:00Z', days: -1, status: 'expired' },
  { name: 'expires today', expiry: '2026-12-30T00:00:00Z', days: 0, status: 'expiring' },
  { name: '45 days left', expiry: '2027-02-13T00:00:00Z', days: 45, status: 'expiring' },
  { name: '46 days left', expiry: '2027-02-14T00:00:00Z', days: 46, status: 'valid' },
  { name: 'no expiration', expiry: null, days: null, status: 'no_expiration' },
];

for (const { name, expiry, days, status } of cases) {
  test(`validity: ${name}`, () => {
    assert.equal(getDaysRemaining(expiry, today), days);
    assert.equal(getValidityStatus(expiry, today), status);
  });
}

test('today changes at midnight in Jakarta, not at midnight UTC', () => {
  assert.equal(getToday(new Date('2026-12-30T16:59:59Z')), '2026-12-30');
  assert.equal(getToday(new Date('2026-12-30T17:00:00Z')), '2026-12-31');
});

test('stored dates keep their calendar day', () => {
  assert.equal(toCalendarDate('2026-12-30T00:00:00Z'), '2026-12-30');
  assert.equal(toCalendarDate('2026-12-30'), '2026-12-30');
  assert.equal(toCalendarDate('not a date'), null);
});

test('document status does not depend on validity', () => {
  assert.equal(getDocumentStatus({ document: null }), 'missing');
  assert.equal(getDocumentStatus({ document: { id: 'DOC-1' } }), 'attached');
});

test('Excel import leaves an empty Department empty, and keeps an existing one', () => {
  const existing = { id: 'EMP-1', name: 'Budi', role: 'Operator', department: 'HSE', email: '', location: 'Jakarta Site' };
  const rows = [
    { row: 2, values: { id: 'EMP-2', name: 'Sari', role: 'Welder', department: '' } },
    { row: 3, values: { id: 'EMP-1', name: 'Budi', role: 'Supervisor', department: '' } },
  ];
  const { plan, errors } = planImport(
    { personnel: { sheet: 'Personnel', rows, headerFound: true }, certifications: null, training: null },
    { personnel: [existing], certifications: [], records: [] },
  );
  assert.deepEqual(errors, []);
  const departments = (people: { department: string }[]) => people.map((person) => person.department);
  assert.deepEqual(departments(plan.personnel.create), ['']);
  assert.deepEqual(departments(plan.personnel.update), ['HSE']);
});
