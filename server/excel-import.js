import ExcelJS from 'exceljs';
import { isActivePersonnel } from '../shared/personnel.js';

// Sheet and column names accepted in English and Indonesian, matched case- and punctuation-insensitively.
const SHEETS = {
  personnel: ['personnel', 'personel', 'karyawan', 'pegawai', 'employees'],
  certifications: ['certifications', 'certification', 'sertifikasi', 'certificationlist', 'catalog', 'katalog'],
  training: ['training', 'trainingrecords', 'pelatihan', 'records', 'trainingrecord'],
};

const COLUMNS = {
  personnel: {
    id: ['employeeid', 'id', 'idkaryawan', 'personnelid'],
    nik: ['nik', 'nomorinduk', 'nomorindukkaryawan', 'noinduk'],
    name: ['name', 'nama', 'fullname', 'namalengkap', 'employeename'],
    role: ['role', 'position', 'jabatan', 'posisi'],
    department: ['department', 'departemen', 'dept', 'divisi'],
    email: ['email', 'surel'],
    location: ['location', 'lokasi', 'site'],
    status: ['status', 'statuspersonel', 'statuskaryawan'],
  },
  certifications: {
    code: ['competencycode', 'code', 'kode', 'kodekompetensi'],
    title: ['title', 'judul', 'certification', 'sertifikasi', 'namasertifikasi', 'trainingtitle'],
    provider: ['provider', 'penyelenggara', 'lembaga', 'issuer'],
    category: ['category', 'kategori', 'defaultcategory'],
    validity: ['validitymonths', 'validity', 'masaberlaku', 'masaberlakubulan', 'berlakubulan'],
    description: ['description', 'deskripsi', 'keterangan'],
  },
  training: {
    employeeId: ['employeeid', 'idkaryawan', 'personnelid'],
    nik: ['nik', 'nomorinduk', 'nomorindukkaryawan', 'noinduk'],
    employeeName: ['employeename', 'name', 'nama', 'namakaryawan'],
    code: ['competencycode', 'code', 'kode', 'kodekompetensi'],
    completed: ['completeddate', 'completed', 'tanggalselesai', 'tanggalpelatihan', 'tanggal'],
    expiry: ['expirydate', 'expiry', 'validuntil', 'berlakusampai', 'tanggalkedaluwarsa', 'kadaluarsa', 'kedaluwarsa'],
  },
};

export const CATEGORIES = [
  'Training Certificate',
  'Professional Certification',
  'Training Attendance Evidence',
  'Technical Competency Assessment',
  'Supporting Competency Record',
  'Other Personnel Document',
];

const norm = (value) => String(value ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');

function cellText(value) {
  if (value === null || value === undefined) return '';
  if (value instanceof Date) return value;
  if (typeof value === 'object') {
    if ('result' in value) return cellText(value.result);
    if ('text' in value) return String(value.text).trim();
    if (Array.isArray(value.richText)) return value.richText.map((part) => part.text).join('').trim();
    if ('hyperlink' in value) return String(value.hyperlink).replace(/^mailto:/, '').trim();
    return '';
  }
  return typeof value === 'string' ? value.trim() : value;
}

/** Returns YYYY-MM-DD for a Date, an Excel serial number, or a text date (YYYY-MM-DD, DD/MM/YYYY, DD-MM-YYYY). */
export function toIsoDate(value) {
  if (value === '' || value === null || value === undefined) return null;
  let date;
  if (value instanceof Date) date = value;
  else if (typeof value === 'number') date = new Date(Math.round((value - 25569) * 86400000));
  else {
    const text = String(value).trim();
    let y; let m; let d; let match;
    if ((match = text.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/))) [y, m, d] = [+match[1], +match[2], +match[3]];
    else if ((match = text.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/))) [y, m, d] = [+match[3], +match[2], +match[1]];
    else return undefined;
    date = new Date(Date.UTC(y, m - 1, d));
    if (date.getUTCFullYear() !== y || date.getUTCMonth() !== m - 1 || date.getUTCDate() !== d) return undefined;
  }
  if (Number.isNaN(date.getTime())) return undefined;
  return date.toISOString().slice(0, 10);
}

export function readSheet(worksheet, columns) {
  let headerRowNumber = 0;
  let map = {};
  // The header is the first row (within the first 5) that names at least two known columns.
  for (let r = 1; r <= Math.min(5, worksheet.rowCount); r += 1) {
    const candidate = {};
    worksheet.getRow(r).eachCell((cell, col) => {
      const key = norm(cellText(cell.value));
      for (const [field, aliases] of Object.entries(columns)) {
        if (!(field in candidate) && aliases.includes(key)) candidate[field] = col;
      }
    });
    if (Object.keys(candidate).length >= 2) { headerRowNumber = r; map = candidate; break; }
  }
  if (!headerRowNumber) return { rows: [], headerFound: false, columns: [] };
  const rows = [];
  for (let r = headerRowNumber + 1; r <= worksheet.rowCount; r += 1) {
    const row = worksheet.getRow(r);
    const values = {};
    let empty = true;
    for (const [field, col] of Object.entries(map)) {
      const cell = row.getCell(col);
      let value = cellText(cell.value);
      // A number shown with leading zeros through a format such as 000000 is read as shown.
      if (typeof value === 'number' && /^0{2,}$/.test(cell.numFmt || '')) value = String(value).padStart(cell.numFmt.length, '0');
      values[field] = value;
      if (value !== '') empty = false;
    }
    if (!empty) rows.push({ row: r, values });
  }
  return { rows, headerFound: true, columns: Object.keys(map) };
}

export async function parseWorkbook(buffer) {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(buffer);
  const result = { personnel: null, certifications: null, training: null };
  workbook.eachSheet((worksheet) => {
    const key = norm(worksheet.name);
    for (const [kind, names] of Object.entries(SHEETS)) {
      if (!result[kind] && names.includes(key)) result[kind] = { sheet: worksheet.name, ...readSheet(worksheet, COLUMNS[kind]) };
    }
  });
  return result;
}

export const str = (value) => (value instanceof Date ? value.toISOString().slice(0, 10) : String(value ?? '').trim());

const STATUS_VALUES = {
  active: ['active', 'aktif', 'ya', 'yes'],
  inactive: ['inactive', 'tidakaktif', 'nonaktif', 'tidak', 'no'],
};

/** Finds people by Employee ID, then NIK, then Name. Contradictions and ambiguous names are errors, never guesses. */
function createPeopleIndex(people) {
  const byId = new Map();
  const nikKey = (nik) => String(nik || '').toUpperCase();
  const all = () => [...byId.values()];
  const set = (person) => byId.set(person.id.toUpperCase(), person);
  people.forEach(set);
  // Lookups by NIK and name are rebuilt only after a change.
  let lookups = null;
  const getLookups = () => {
    if (lookups) return lookups;
    lookups = { byNik: new Map(), byName: new Map() };
    for (const person of all()) {
      if (person.nik) lookups.byNik.set(nikKey(person.nik), person);
      const key = norm(person.name);
      lookups.byName.set(key, [...(lookups.byName.get(key) || []), person]);
    }
    return lookups;
  };
  const describe = (person) => `${person.name} (${person.id})`;
  return {
    add(person) {
      const previous = byId.get(person.id.toUpperCase());
      set(person);
      if (!lookups) return;
      if (previous) { lookups = null; return; }
      if (person.nik) lookups.byNik.set(nikKey(person.nik), person);
      const key = norm(person.name);
      lookups.byName.set(key, [...(lookups.byName.get(key) || []), person]);
    },
    find({ id, nik, name }) {
      const { byNik, byName } = getLookups();
      const nikOwner = nik ? byNik.get(nikKey(nik)) : undefined;
      const namesakes = name ? byName.get(norm(name)) || [] : [];
      if (nikOwner && namesakes.length && !namesakes.includes(nikOwner)) {
        return { error: `NIK ${nik} belongs to ${describe(nikOwner)}, but the name matches ${namesakes.map(describe).join(', ')}.` };
      }
      if (id) {
        const person = byId.get(id.toUpperCase());
        if (nikOwner && nikOwner !== person) return { error: `NIK ${nik} belongs to ${describe(nikOwner)}, not to ${id}.` };
        return { person };
      }
      if (nikOwner) return { person: nikOwner };
      if (namesakes.length > 1) return { error: `${namesakes.length} people have this name (${namesakes.map((p) => p.id).join(', ')}). Fill in Employee ID.` };
      const [person] = namesakes;
      if (person && nik && person.nik) return { error: `The name matches ${describe(person)}, whose NIK is ${person.nik}, not ${nik}. Fill in Employee ID.` };
      return { person };
    },
  };
}

/**
 * Validates parsed sheets against the current data and returns the changes to make.
 * `existing` holds { personnel: [], certifications: [], records: [{ id, personnel_id, certification_id, data }] }.
 */
export function planImport(parsed, existing) {
  const errors = [];
  const plan = { personnel: { create: [], update: [] }, certifications: { create: [], update: [] }, training: { create: [], update: [], unchanged: 0 } };
  const err = (sheet, row, message) => errors.push({ sheet, row, message });

  if (!parsed.personnel && !parsed.certifications && !parsed.training) {
    err('-', 0, 'No sheet named Personnel, Certifications or Training was found. Download the template to see the expected layout.');
    return { plan, errors };
  }

  // Personnel
  const people = createPeopleIndex(existing.personnel);
  let nextNumber = Math.max(1200, ...existing.personnel.map((p) => (/^EMP-\d+$/.test(p.id) ? Number(p.id.slice(4)) : 0))) + 1;
  if (parsed.personnel) {
    const { sheet, rows, headerFound } = parsed.personnel;
    if (!headerFound) err(sheet, 1, 'Header row not found. Expected columns such as Employee ID, Name, Role, Department.');
    const seen = new Set();
    for (const { row, values } of rows) {
      const name = str(values.name);
      const role = str(values.role);
      const id = str(values.id).toUpperCase();
      if (!name) { err(sheet, row, 'Name is required.'); continue; }
      const nik = str(values.nik);
      if (nik.length > 50) { err(sheet, row, 'NIK can be at most 50 characters.'); continue; }
      const rawStatus = str(values.status);
      const status = Object.keys(STATUS_VALUES).find((key) => STATUS_VALUES[key].includes(norm(rawStatus)));
      if (rawStatus && !status) { err(sheet, row, `Unknown status "${rawStatus}". Use Aktif or Tidak Aktif.`); continue; }
      const { person: current, error } = people.find({ id, nik, name });
      if (error) { err(sheet, row, error); continue; }
      if (current && seen.has(current.id)) { err(sheet, row, `Duplicate person in this sheet (${id || nik || name}).`); continue; }
      if (!current && !role) { err(sheet, row, 'Role is required for a new person.'); continue; }
      const person = {
        id: current?.id || id || `EMP-${nextNumber++}`,
        name: current && !id && !nik ? current.name : name,
        nik: nik || current?.nik || '',
        role: role || current.role,
        department: str(values.department) || current?.department || '',
        email: str(values.email) || current?.email || '',
        location: str(values.location) || current?.location || 'Jakarta Site',
        status: status || (isActivePersonnel(current) ? 'active' : 'inactive'),
      };
      if (current) {
        const before = { ...current, nik: current.nik || '', status: isActivePersonnel(current) ? 'active' : 'inactive' };
        const changed = ['name', 'nik', 'role', 'department', 'email', 'location', 'status'].some((f) => person[f] !== before[f]);
        if (changed) plan.personnel.update.push(person);
      } else plan.personnel.create.push(person);
      people.add(person);
      seen.add(person.id);
    }
  }

  // Certifications
  const certsByCode = new Map(existing.certifications.map((c) => [c.competency_code.toUpperCase(), c]));
  if (parsed.certifications) {
    const { sheet, rows, headerFound } = parsed.certifications;
    if (!headerFound) err(sheet, 1, 'Header row not found. Expected columns such as Competency Code, Title, Provider.');
    const seen = new Set();
    for (const { row, values } of rows) {
      const code = str(values.code).toUpperCase();
      if (!code) { err(sheet, row, 'Competency Code is required.'); continue; }
      if (seen.has(code)) { err(sheet, row, `Duplicate competency code ${code} in this sheet.`); continue; }
      seen.add(code);
      const current = certsByCode.get(code);
      const title = str(values.title) || current?.title || '';
      const provider = str(values.provider) || current?.provider || '';
      if (!title || !provider) { err(sheet, row, 'Title and Provider are required for a new certification.'); continue; }
      let validity = current ? current.validity_months : null;
      const rawValidity = str(values.validity);
      if (rawValidity) {
        if (/^(0|-|permanent|permanen|tidak ada|none)$/i.test(rawValidity)) validity = null;
        else if (/^\d+$/.test(rawValidity) && Number(rawValidity) > 0) validity = Number(rawValidity);
        else { err(sheet, row, `Validity must be a number of months, or 0 for permanent (got "${rawValidity}").`); continue; }
      }
      const rawCategory = str(values.category);
      const category = rawCategory ? CATEGORIES.find((c) => norm(c) === norm(rawCategory)) : current?.default_category || 'Training Certificate';
      if (!category) { err(sheet, row, `Unknown category "${rawCategory}". Use one of: ${CATEGORIES.join(', ')}.`); continue; }
      const item = {
        id: current?.id || null,
        competency_code: code,
        title,
        provider,
        default_category: category,
        validity_months: validity,
        description: str(values.description) || current?.description || '',
        created_at: current?.created_at || new Date().toISOString(),
      };
      if (current) {
        const changed = ['title', 'provider', 'default_category', 'validity_months', 'description'].some((f) => item[f] !== (current[f] ?? (f === 'description' ? '' : null)));
        if (changed) plan.certifications.update.push(item);
      } else plan.certifications.create.push(item);
      certsByCode.set(code, item);
    }
  }

  // Training records
  if (parsed.training) {
    const { sheet, rows, headerFound } = parsed.training;
    if (!headerFound) err(sheet, 1, 'Header row not found. Expected columns such as Employee ID, Competency Code, Completed Date.');
    const recordKey = (personId, code, completed) => `${personId.toUpperCase()}|${code}|${completed}`;
    const existingByKey = new Map();
    const certCodeById = new Map(existing.certifications.map((c) => [c.id, c.competency_code.toUpperCase()]));
    for (const record of existing.records) {
      const completed = String(record.data.completed_date || '').slice(0, 10);
      existingByKey.set(recordKey(record.personnel_id, certCodeById.get(record.certification_id) || '', completed), record);
    }
    const seen = new Set();
    for (const { row, values } of rows) {
      const id = str(values.employeeId).toUpperCase();
      const name = str(values.employeeName);
      const nik = str(values.nik);
      if (!id && !nik && !name) { err(sheet, row, 'Employee ID, NIK or Employee Name is required.'); continue; }
      const { person, error } = people.find({ id, nik, name });
      if (error) { err(sheet, row, error); continue; }
      if (!person) { err(sheet, row, `Employee ${id || nik || name} was not found in the Personnel Directory or the Personnel sheet.`); continue; }
      const code = str(values.code).toUpperCase();
      const cert = certsByCode.get(code);
      if (!code) { err(sheet, row, 'Competency Code is required.'); continue; }
      if (!cert) { err(sheet, row, `Competency code ${code} was not found in the Certification List or the Certifications sheet.`); continue; }
      const completed = toIsoDate(values.completed);
      if (!completed) { err(sheet, row, completed === null ? 'Completed Date is required.' : `Completed Date "${str(values.completed)}" is not a valid date (use YYYY-MM-DD or DD/MM/YYYY).`); continue; }
      let expiry = toIsoDate(values.expiry);
      if (expiry === undefined) { err(sheet, row, `Expiry Date "${str(values.expiry)}" is not a valid date (use YYYY-MM-DD or DD/MM/YYYY).`); continue; }
      if (expiry === null && cert.validity_months) {
        const date = new Date(`${completed}T00:00:00Z`);
        date.setUTCMonth(date.getUTCMonth() + cert.validity_months);
        expiry = date.toISOString().slice(0, 10);
      }
      if (expiry && expiry < completed) { err(sheet, row, 'Expiry Date is before Completed Date.'); continue; }
      const key = recordKey(person.id, code, completed);
      if (seen.has(key)) { err(sheet, row, 'Duplicate training row (same employee, competency code and completed date).'); continue; }
      seen.add(key);
      const entry = { personnel: person, certification: cert, completed_date: `${completed}T00:00:00.000Z`, expiry_date: expiry ? `${expiry}T00:00:00.000Z` : null };
      const current = existingByKey.get(key);
      if (!current) plan.training.create.push(entry);
      else if (String(current.data.expiry_date || '').slice(0, 10) !== (expiry || '')) plan.training.update.push({ ...entry, id: current.id });
      else plan.training.unchanged += 1;
    }
  }

  return { plan, errors };
}

export function summarize(plan) {
  return {
    personnel: { create: plan.personnel.create.length, update: plan.personnel.update.length },
    certifications: { create: plan.certifications.create.length, update: plan.certifications.update.length },
    training: { create: plan.training.create.length, update: plan.training.update.length, unchanged: plan.training.unchanged },
  };
}

export async function buildTemplate() {
  const workbook = new ExcelJS.Workbook();
  const add = (name, headers, example, widths) => {
    const sheet = workbook.addWorksheet(name);
    sheet.addRow(headers);
    sheet.addRow(example);
    sheet.getRow(1).font = { bold: true };
    sheet.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF5D061' } };
    sheet.views = [{ state: 'frozen', ySplit: 1 }];
    headers.forEach((_, i) => { sheet.getColumn(i + 1).width = widths[i]; });
    return sheet;
  };
  const personnel = add('Personnel', ['Employee ID', 'NIK', 'Name', 'Role', 'Department', 'Email', 'Location', 'Status'],
    ['EMP-2001', '070050', 'Contoh Nama', 'Maintenance Technician', 'Field Operations', 'nama@company.co.id', 'Balikpapan Plant', 'Aktif'],
    [14, 16, 28, 28, 22, 30, 22, 14]);
  personnel.getColumn(2).numFmt = '@';
  personnel.getCell('H2').dataValidation = { type: 'list', allowBlank: true, formulae: ['"Aktif,Tidak Aktif"'] };
  const certs = add('Certifications', ['Competency Code', 'Title', 'Provider', 'Category', 'Validity (months)', 'Description'],
    ['HSE-K3-401', 'Ahli K3 Umum', 'Kemnaker RI', 'Professional Certification', 36, 'Isi 0 untuk sertifikat tanpa masa berlaku'],
    [18, 34, 26, 30, 18, 40]);
  certs.getCell('D2').dataValidation = { type: 'list', allowBlank: true, formulae: [`"${CATEGORIES.join(',')}"`] };
  const training = add('Training', ['Employee ID', 'NIK', 'Employee Name', 'Competency Code', 'Completed Date', 'Expiry Date'],
    ['EMP-2001', '070050', 'Contoh Nama', 'HSE-K3-401', new Date(Date.UTC(2025, 10, 18)), null],
    [14, 16, 28, 18, 16, 16]);
  training.getColumn(2).numFmt = '@';
  training.getColumn(5).numFmt = 'yyyy-mm-dd';
  training.getColumn(6).numFmt = 'yyyy-mm-dd';
  const notes = workbook.addWorksheet('Petunjuk');
  [
    'Petunjuk import',
    '1. Isi sheet yang diperlukan saja; sheet yang kosong atau dihapus akan dilewati. Hapus baris contoh sebelum import.',
    '2. Personnel: Employee ID boleh kosong (ID dibuat otomatis). Jika ID atau nama sudah ada, datanya diperbarui. Department boleh kosong.',
    '   NIK berupa teks (contoh 070050), boleh kosong, dan harus unik. Status: Aktif atau Tidak Aktif; kosong berarti tidak diubah.',
    '   Orang dicocokkan lewat Employee ID, lalu NIK, lalu Name. Jika NIK dan Name menunjuk ke orang berbeda, baris itu ditolak.',
    '3. Certifications: dicocokkan lewat Competency Code. Validity (months) diisi 0 untuk sertifikat tanpa masa berlaku.',
    '4. Training: isi Employee ID, NIK atau Employee Name, Competency Code dan Completed Date.',
    '   Expiry Date boleh kosong: dihitung otomatis dari masa berlaku sertifikasi.',
    '5. Format tanggal: tanggal Excel, YYYY-MM-DD, atau DD/MM/YYYY.',
    '6. File sertifikat (PDF/gambar) tidak diimpor lewat Excel; unggah dari halaman Training & Certifications atau Bulk Upload Certificates.',
  ].forEach((line) => notes.addRow([line]));
  notes.getRow(1).font = { bold: true };
  notes.getColumn(1).width = 110;
  return workbook.xlsx.writeBuffer();
}
