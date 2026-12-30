export type SupportedExtension = 'PDF' | 'JPG' | 'JPEG' | 'PNG' | 'DOCX' | 'XLSX';

export type DocumentCategory =
  | 'Training Certificate'
  | 'Professional Certification'
  | 'Training Attendance Evidence'
  | 'Technical Competency Assessment'
  | 'Supporting Competency Record'
  | 'Other Personnel Document';

export type UserRole = 'hr_admin' | 'supervisor' | 'employee_self' | 'auditor';

export type PersonnelStatus = 'active' | 'inactive';

export type NavSection =
  | 'training'
  | 'matrix'
  | 'certifications'
  | 'participants'
  | 'personnel'
  | 'history'
  | 'policy'
  | 'users'
  | 'import'
  | 'bulk';

export interface AppUser {
  id: string;
  username: string;
  name: string;
  role: UserRole;
  created_at: string;
}

export interface CertificationCatalogItem {
  id: string;
  competency_code: string;
  title: string;
  provider: string;
  default_category: DocumentCategory;
  validity_months: number | null;
  description?: string;
  created_at: string;
}

export type AuditActionType =
  | 'upload'
  | 'replace'
  | 'view'
  | 'download'
  | 'delete';

export interface PersonnelDocumentRecord {
  id: string;
  personnel_id: string;
  training_record_id: string;
  original_filename: string;
  file_extension: SupportedExtension;
  category: DocumentCategory;
  storage_provider: 'rustfs' | 'sumopod_vps';
  storage_file_id: string;
  mime_type: string;
  file_size: number;
  uploaded_by: string;
  uploaded_at: string;
  is_active: boolean;
  version: number;
  object_url?: string;
  issuing_body?: string;
  certificate_number?: string;
}

export interface TrainingRecord {
  id: string;
  personnel_id: string;
  employee_name: string;
  employee_nik?: string;
  personnel_status?: PersonnelStatus;
  employee_role: string;
  department: string;
  training_title: string;
  training_provider: string;
  competency_code: string;
  completed_date: string;
  expiry_date: string | null;
  document: PersonnelDocumentRecord | null;
  previous_versions: PersonnelDocumentRecord[];
}

export interface PersonnelMember {
  id: string;
  nik?: string;
  status?: PersonnelStatus;
  name: string;
  role: string;
  department: string;
  email: string;
  location: string;
}

export interface DocumentAuditEntry {
  id: string;
  document_id: string;
  personnel_id: string;
  employee_name: string;
  training_record_id: string;
  training_title: string;
  original_filename: string;
  file_extension: SupportedExtension;
  file_size: number;
  storage_file_id: string;
  action: AuditActionType;
  actor_name: string;
  actor_role: UserRole;
  timestamp: string;
  notes?: string;
}

export interface StoragePolicyConfig {
  maxFileSizeMb: number;
  allowedExtensions: SupportedExtension[];
  requireCategorySelection: boolean;
  privatePathTemplate: string;
}

export interface AppNotification {
  id: string;
  title: string;
  message: string;
  timestamp: string;
  kind: 'info' | 'success' | 'warning' | 'error';
  read: boolean;
}
