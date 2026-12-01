import { Bell, Check, X } from 'lucide-react';
import { AppNotification } from '../types/training';
import { formatDisplayDateTime } from '../utils/fileHelpers';

interface NotificationsDrawerProps {
  isOpen: boolean;
  notifications: AppNotification[];
  onClose: () => void;
  onMarkAllRead: () => void;
}

export function NotificationsDrawer({
  isOpen,
  notifications,
  onClose,
  onMarkAllRead,
}: NotificationsDrawerProps) {
  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-[#282F44]/40">
      <div className="fixed inset-0" onClick={onClose} aria-hidden="true" />
      <div className="relative z-10 w-full max-w-md bg-white border-l border-slate-200 h-full flex flex-col shadow-xl">
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200 bg-[#282F44] text-white">
          <div className="flex items-center gap-2">
            <Bell className="h-4 w-4 text-[#F5D061]" />
            <h2 className="font-display text-base font-semibold text-white">
              Notifications
            </h2>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onMarkAllRead}
              className="inline-flex items-center gap-1 text-xs font-medium text-[#F5D061] hover:text-white px-2 py-1 rounded-md hover:bg-white/10 whitespace-nowrap"
            >
              <Check className="h-3.5 w-3.5" />
              Mark all read
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg text-slate-300 hover:text-white hover:bg-white/10"
              aria-label="Close notifications"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto divide-y divide-slate-200">
          {notifications.length === 0 ? (
            <div className="p-8 text-center text-sm text-slate-500">
              No notifications yet.
            </div>
          ) : (
            notifications.map((item) => (
              <div
                key={item.id}
                className={`p-4 ${item.read ? 'bg-white' : 'bg-[#F5D061]/15'}`}
              >
                <div className="flex items-start justify-between gap-2">
                  <p className="text-sm font-medium text-[#282F44]">{item.title}</p>
                  {!item.read && (
                    <span className="text-xs font-semibold text-[#8A640B] shrink-0">
                      New
                    </span>
                  )}
                </div>
                <p className="text-xs text-slate-600 mt-1 leading-relaxed">
                  {item.message}
                </p>
                <p className="text-xs text-slate-400 font-mono tabular-nums mt-2">
                  {formatDisplayDateTime(item.timestamp)}
                </p>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
