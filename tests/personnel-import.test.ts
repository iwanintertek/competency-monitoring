import assert from 'node:assert/strict';
import { test } from 'node:test';
import ExcelJS from 'exceljs';
import { buildTemplate, parseWorkbook, planImport } from '../server/excel-import.js';

interface Person { id: string; nik?: string; name: string; role: string; department: string; email: string; location: string; status?: string }
const person = (id: string, name: string, nik?: string, status?: string): Person =>
  ({ id, name, role: 'Operator', department: 'HSE', email: '', location: 'Jakarta Site', ...(nik ? { nik } : {}), ...(status ? { status } : {}) });
const certification = { id: 'CRT-1', competency_code: 'HSE-1', title: 'K3', provider: 'Kemnaker', validity_months: null };

async function plan(personnel: Person[], sheets: Record<string, unknown[][]>) {
  const workbook = new ExcelJS.Workbook();
  for (const [name, rows] of Object.entries(sheets)) workbook.addWorksheet(name).addRows(rows);
  const parsed = await parseWorkbook(await workbook.xlsx.writeBuffer());
  const result = planImport(parsed, { personnel, certifications: [certification], records: [] } as unknown as Parameters<typeof planImport>[1]);
  return {
    create: result.plan.personnel.create as Person[],
    update: result.plan.personnel.update as Person[],
    training: result.plan.training.create as { personnel: Person }[],
    errors: result.errors as { row: number; message: string }[],
  };
}
const header = ['Employee ID', 'NIK', 'Name', 'Role', 'Status'];

test('NIK is separate from Employee ID and keeps leading zeros', async () => {
  const { create, errors } = await plan([], { Personnel: [header, ['', '070050', 'Budi', 'Operator', '']] });
  assert.deepEqual(errors, []);
  assert.equal(create[0].id, 'EMP-1201');
  assert.equal(create[0].nik, '070050');
  assert.equal(create[0].status, 'active');
});

test('a number formatted as 000000 is read the way Excel shows it', async () => {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet('Personnel');
  sheet.addRows([header, ['', 70050, 'Budi', 'Operator', '']]);
  sheet.getCell('B2').numFmt = '000000';
  const parsed = await parseWorkbook(await workbook.xlsx.writeBuffer());
  assert.equal((parsed.personnel as unknown as { rows: { values: { nik: string } }[] }).rows[0].values.nik, '070050');
});

test('people are matched by Employee ID, then NIK, then Name', async () => {
  const people = [person('EMP-1', 'Budi', '070050'), person('EMP-2', 'Sari', '070051'), person('EMP-3', 'Tono')];
  const { create, update, errors } = await plan(people, {
    Personnel: [header, ['EMP-1', '070099', 'Budi', 'A', ''], ['', '070051', 'Sari Dewi', 'B', ''], ['', '070052', 'Tono', 'C', '']],
  });
  assert.deepEqual(errors, []);
  assert.deepEqual(create, []);
  assert.deepEqual(update.map((p) => [p.id, p.nik, p.name, p.role]), [['EMP-1', '070099', 'Budi', 'A'], ['EMP-2', '070051', 'Sari Dewi', 'B'], ['EMP-3', '070052', 'Tono', 'C']]);
});

test('contradicting or ambiguous rows are errors, in both sheets', async () => {
  const people = [person('EMP-1', 'Budi', '070050'), person('EMP-2', 'Sari', '070051'), person('EMP-3', 'Tono'), person('EMP-4', 'Tono')];
  const { create, update, training, errors } = await plan(people, {
    Personnel: [
      header,
      ['', '070050', 'Sari', 'X', ''], // NIK and Name are different people
      ['EMP-2', '070050', 'Sari', 'X', ''], // NIK belongs to someone else
      ['', '079999', 'Budi', 'X', ''], // name exists with another NIK
      ['', '', 'Tono', 'X', ''], // two people with this name
      ['EMP-9', '070051', 'Baru', 'X', ''], // new person with a used NIK
      ['EMP-1', '', 'Budi', 'X', 'cuti'], // unknown status
    ],
    Training: [['NIK', 'Employee Name', 'Competency Code', 'Completed Date'], ['070050', 'Sari', 'HSE-1', '2025-11-18'], ['070050', '', 'HSE-1', '2025-11-18']],
  });
  assert.deepEqual([create, update], [[], []]);
  assert.deepEqual(errors.map((e) => e.row), [2, 3, 4, 5, 6, 7, 2]);
  assert.match(errors[0].message, /NIK 070050 belongs to Budi \(EMP-1\), but the name matches Sari \(EMP-2\)/);
  assert.equal(training.length, 1);
  assert.equal(training[0].personnel.id, 'EMP-1');
});

test('the same NIK twice in one sheet is an error', async () => {
  const { errors } = await plan([], { Personnel: [header, ['EMP-1', '070050', 'Budi', 'X', ''], ['EMP-2', '070050', 'Sari', 'X', '']] });
  assert.deepEqual(errors.map((e) => e.row), [3]);
});

test('status can be changed, and an empty NIK or Status changes nothing', async () => {
  const people = [person('EMP-1', 'Budi', '070050'), person('EMP-2', 'Sari', '070051', 'inactive'), person('EMP-3', 'Tono')];
  const { update, errors } = await plan(people, {
    Personnel: [header, ['EMP-1', '', 'Budi', 'Operator', 'Tidak Aktif'], ['EMP-2', '', 'Sari', 'Operator', ''], ['EMP-3', '', 'Tono', 'Operator', '']],
  });
  assert.deepEqual(errors, []);
  assert.deepEqual(update.map((p) => [p.id, p.nik, p.status]), [['EMP-1', '070050', 'inactive']]);
});

test('the template can be imported as it is', async () => {
  const parsed = await parseWorkbook(await buildTemplate());
  const { plan: result, errors } = planImport(parsed, { personnel: [], certifications: [], records: [] });
  assert.deepEqual(errors, []);
  assert.equal((result.personnel.create as Person[])[0].nik, '070050');
});
