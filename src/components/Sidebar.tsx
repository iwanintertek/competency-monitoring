import {
  Award,
  CheckSquare,
  Clock,
  FileBadge2,
  FileSpreadsheet,
  FolderUp,
  LayoutGrid,
  ShieldCheck,
  Users,
  UserCog,
  X,
} from 'lucide-react';
import { NavSection, UserRole } from '../types/training';
import { CURRENT_USER_BY_ROLE } from '../utils/fileHelpers';

interface SidebarProps {
  activeSection: NavSection;
  onSelectSection: (section: NavSection) => void;
  currentRole: UserRole;
  isOpenMobile: boolean;
  onCloseMobile: () => void;
  missingCount: number;
  userName: string;
}

const NAV_ITEMS: { id: NavSection; label: string; icon: typeof Award }[] = [
  { id: 'training', label: 'Training & Certifications', icon: Award },
  { id: 'matrix', label: 'Competency Matrix', icon: LayoutGrid },
  { id: 'certifications', label: 'Certification List', icon: FileBadge2 },
  { id: 'participants', label: 'Training Participants', icon: CheckSquare },
  { id: 'personnel', label: 'Personnel Directory', icon: Users },
  { id: 'history', label: 'Upload History', icon: Clock },
  { id: 'policy', label: 'Storage & Access Policy', icon: ShieldCheck },
  { id: 'users', label: 'User Management', icon: UserCog },
  { id: 'import', label: 'Import from Excel', icon: FileSpreadsheet },
  { id: 'bulk', label: 'Bulk Upload Certificates', icon: FolderUp },
];

const ADMIN_ONLY: NavSection[] = ['users', 'import', 'bulk'];

export function Sidebar({
  activeSection,
  onSelectSection,
  currentRole,
  isOpenMobile,
  onCloseMobile,
  missingCount,
  userName,
}: SidebarProps) {
  const roleLabel = CURRENT_USER_BY_ROLE[currentRole].label;

  const content = (
    <div className="flex h-full flex-col justify-between bg-[#282F44] text-white border-r border-[#1F2537] w-64">
      <div>
        <div className="flex items-center justify-between px-5 h-16 border-b border-white/10">
          <span className="font-display text-base font-bold tracking-tight text-white whitespace-nowrap">
            Competency Hub
          </span>
          <button
            type="button"
            onClick={onCloseMobile}
            className="lg:hidden p-1.5 rounded-md text-slate-300 hover:text-white hover:bg-white/10"
            aria-label="Close navigation menu"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <nav className="px-3 py-4 space-y-1" aria-label="Primary navigation">
          {NAV_ITEMS.filter((item) => !ADMIN_ONLY.includes(item.id) || currentRole === 'hr_admin').map((item) => {
            const Icon = item.icon;
            const isActive = activeSection === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  onSelectSection(item.id);
                  onCloseMobile();
                }}
                className={`w-full flex items-center justify-between px-3 py-2.5 rounded-lg text-sm font-medium transition-colors whitespace-nowrap ${
                  isActive
                    ? 'bg-[#E6AF2E] text-[#282F44] font-semibold'
                    : 'text-slate-200 hover:text-white hover:bg-white/10'
                }`}
              >
                <span className="flex items-center gap-2.5 truncate">
                  <Icon
                    className={`h-4 w-4 shrink-0 ${
                      isActive ? 'text-[#282F44]' : 'text-[#F5D061]'
                    }`}
                  />
                  <span className="truncate">{item.label}</span>
                </span>
                {item.id === 'training' && missingCount > 0 && (
                  <span
                    className={`font-mono text-xs tabular-nums font-semibold ${
                      isActive ? 'text-[#282F44]' : 'text-[#F5D061]'
                    }`}
                  >
                    {missingCount}
                  </span>
                )}
              </button>
            );
          })}
        </nav>
      </div>

      <div className="p-4 border-t border-white/10">
        <p className="text-xs text-slate-300">Signed in as</p>
        <p className="text-sm font-semibold text-white truncate mt-0.5">
          {userName}
        </p>
        <p className="text-xs text-[#F5D061] truncate">{roleLabel}</p>
      </div>
    </div>
  );

  return (
    <>
      <aside className="hidden lg:block shrink-0">{content}</aside>

      {isOpenMobile && (
        <div className="fixed inset-0 z-40 flex lg:hidden">
          <div
            className="fixed inset-0 bg-[#282F44]/60"
            onClick={onCloseMobile}
            aria-hidden="true"
          />
          <aside className="relative z-50 h-full">{content}</aside>
        </div>
      )}
    </>
  );
}
