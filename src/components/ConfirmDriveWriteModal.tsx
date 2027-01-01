import React from 'react';
import { CloudUpload, AlertTriangle, Loader2, X } from 'lucide-react';
import { PendingDriveWrite } from '../types/kinledger';

interface ConfirmDriveWriteModalProps {
  pending: PendingDriveWrite | null;
  isSubmitting: boolean;
  error: string | null;
  onConfirm: () => void;
  onCancel: () => void;
}

export const ConfirmDriveWriteModal: React.FC<ConfirmDriveWriteModalProps> = ({
  pending,
  isSubmitting,
  error,
  onConfirm,
  onCancel,
}) => {
  if (!pending) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/55 backdrop-blur-xs p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="drive-confirm-title"
    >
      <div className="w-full sm:max-w-md rounded-t-3xl sm:rounded-3xl bg-white dark:bg-[#131A22] border-t sm:border border-slate-200 dark:border-slate-800 p-6 pb-safe shadow-2xl">
        <div className="w-10 h-1 bg-slate-300 dark:bg-slate-700 rounded-full mx-auto mb-4 sm:hidden" />

        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3">
            <div
              className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
                pending.destructive
                  ? 'bg-rose-50 dark:bg-rose-950/50 text-rose-700 dark:text-rose-400'
                  : 'bg-teal-50 dark:bg-teal-950/50 text-teal-700 dark:text-teal-400'
              }`}
            >
              {pending.destructive ? (
                <AlertTriangle className="w-5 h-5" />
              ) : (
                <CloudUpload className="w-5 h-5" />
              )}
            </div>
            <div>
              <h3 id="drive-confirm-title" className="text-base font-bold text-slate-900 dark:text-slate-100">
                {pending.title}
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Pull-before-write merge to Google Drive
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onCancel}
            disabled={isSubmitting}
            className="min-h-[44px] min-w-[44px] -mr-2 -mt-2 flex items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40"
            aria-label="Cancel update"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <p className="mt-4 text-sm leading-relaxed text-slate-600 dark:text-slate-300">
          {pending.description}
        </p>

        {pending.details && pending.details.length > 0 && (
          <ul className="mt-3 space-y-1.5 rounded-xl bg-slate-50 dark:bg-slate-900/70 border border-slate-200/80 dark:border-slate-800 p-3 text-xs text-slate-700 dark:text-slate-300">
            {pending.details.map((line, idx) => (
              <li key={idx} className="leading-snug">
                {line}
              </li>
            ))}
          </ul>
        )}

        {error && (
          <div className="mt-3 rounded-xl bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-900 px-3.5 py-2.5 text-xs text-rose-800 dark:text-rose-200">
            {error}
          </div>
        )}

        <div className="mt-5 flex items-center gap-3">
          <button
            type="button"
            onClick={onCancel}
            disabled={isSubmitting}
            className="flex-1 min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 text-sm font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition disabled:opacity-40"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={onConfirm}
            disabled={isSubmitting}
            className={`flex-1 min-h-[44px] rounded-xl text-sm font-semibold text-white flex items-center justify-center gap-2 transition disabled:opacity-60 ${
              pending.destructive
                ? 'bg-rose-700 hover:bg-rose-800'
                : 'bg-teal-700 hover:bg-teal-800'
            }`}
          >
            {isSubmitting ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>Syncing…</span>
              </>
            ) : (
              <span>{pending.confirmLabel || 'Save to Drive'}</span>
            )}
          </button>
        </div>
      </div>
    </div>
  );
};
