import React from 'react';
import { AlertTriangle } from 'lucide-react';

interface PlayConfirmDialogProps {
  title: string;
  description: string;
  confirmLabel?: string;
  cancelLabel?: string;
  destructive?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

export const PlayConfirmDialog: React.FC<PlayConfirmDialogProps> = ({
  title,
  description,
  confirmLabel = 'Confirm',
  cancelLabel = 'Cancel',
  destructive = false,
  onConfirm,
  onCancel,
}) => {
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="play-confirm-title"
      className="fixed inset-0 z-[80] bg-slate-900/45 backdrop-blur-xs flex items-center justify-center p-4"
    >
      <div className="w-full max-w-sm rounded-2xl bg-white border border-[#E2E8F0] shadow-[0_24px_48px_-12px_rgba(15,23,42,0.24)] p-5 flex flex-col gap-4">
        <div className="flex items-start gap-3">
          {destructive && (
            <AlertTriangle className="w-5 h-5 text-[#DC2626] shrink-0 mt-0.5" aria-hidden="true" />
          )}
          <div className="flex flex-col gap-1.5">
            <h3 id="play-confirm-title" className="font-display font-bold text-base text-[#0F172A]">
              {title}
            </h3>
            <p className="text-sm text-[#475569] leading-relaxed">{description}</p>
          </div>
        </div>
        <div className="flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onCancel}
            className="h-10 px-4 rounded-xl bg-[#F8FAFC] border border-[#CBD5E1] hover:border-[#62A9F1] text-sm font-semibold text-[#0F172A] transition-colors cursor-pointer whitespace-nowrap"
          >
            {cancelLabel}
          </button>
          <button
            type="button"
            onClick={onConfirm}
            className={`h-10 px-4 rounded-xl text-sm font-bold transition-colors cursor-pointer whitespace-nowrap ${
              destructive
                ? 'bg-[#DC2626] hover:bg-[#B91C1C] text-white'
                : 'bg-[#62A9F1] hover:bg-[#4B97E8] text-[#0D0D0D]'
            }`}
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
};
