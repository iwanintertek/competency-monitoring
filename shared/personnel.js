// Personnel rules shared by the React app and the server. `id` (EMP-xxxx) is the key; NIK is an optional, unique text field.

/** @typedef {'active' | 'inactive'} PersonnelStatus */

/** @type {Record<PersonnelStatus, string>} */
export const PERSONNEL_STATUS_LABELS = { active: 'Active', inactive: 'Inactive' };

/**
 * People saved before this field existed have no status and count as active.
 * @param {{ status?: string } | null | undefined} person
 */
export function isActivePersonnel(person) {
  return person?.status !== 'inactive';
}
