// Single source of truth for what each role may do. The React app uses it to show or hide actions, the server to enforce them.

/** @typedef {'hr_admin' | 'supervisor' | 'employee_self' | 'auditor'} Role */
/** @typedef {'view' | 'download' | 'upload' | 'replace' | 'delete' | 'policy'} RecordAction */

// Accounts are not linked to a department or an employee yet, so these apply to every supervisor / employee account.
export const SUPERVISOR_DEPARTMENT = 'Field Operations';
export const SELF_EMPLOYEE_ID = 'EMP-1042';

/**
 * Adding personnel, certifications and training records.
 * @param {Role} role
 */
export function canManageRecords(role) {
  return role === 'hr_admin' || role === 'supervisor';
}

/**
 * @param {Role} role
 * @param {RecordAction} action
 * @param {{ personnel_id: string, department: string }} [record]
 * @returns {boolean}
 */
export function canUserPerformAction(role, action, record) {
  if (role === 'hr_admin') return true;
  if (action === 'policy') return false;
  const isReading = action === 'view' || action === 'download';
  if (role === 'auditor') return isReading;
  if (role === 'supervisor') {
    if (action === 'delete') return false;
    return isReading || !record || record.department === SUPERVISOR_DEPARTMENT;
  }
  if (role === 'employee_self') {
    return record?.personnel_id === SELF_EMPLOYEE_ID && (isReading || action === 'upload');
  }
  return false;
}
