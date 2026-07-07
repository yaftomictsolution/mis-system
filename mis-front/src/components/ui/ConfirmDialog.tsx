'use client'

import { Modal } from './modal'
import { AlertTriangle } from 'lucide-react'
import { useLanguage } from "../../../app/context/LanguageContext";

interface ConfirmDialogProps {
  isOpen: boolean
  onClose: () => void
  onConfirm: () => void
  title: string
  message: string
  confirmLabel?: string
  confirmVariant?: "danger" | "success"
}

export function ConfirmDialog({
  isOpen,
  onClose,
  onConfirm,
  title,
  message,
  confirmLabel = "Delete",
  confirmVariant = "danger",
}: ConfirmDialogProps) {
  const { t, tr } = useLanguage()
  const confirmClasses =
    confirmVariant === "success"
      ? "bg-emerald-600 hover:bg-emerald-700 shadow-lg shadow-emerald-500/20"
      : "bg-red-600 hover:bg-red-700 shadow-lg shadow-red-500/20"

  return (
    <Modal isOpen={isOpen} onClose={onClose} title={title} size="sm">
      <div className="flex flex-col items-center text-center">
        <div className="w-12 h-12 rounded-full bg-red-100 dark:bg-red-500/10 flex items-center justify-center mb-4 text-red-600 dark:text-red-400">
          <AlertTriangle size={24} />
        </div>
        <p className="text-slate-600 dark:text-slate-300 mb-8">{tr(message)}</p>
        <div className="flex gap-3 w-full">
          <button
            type="button"
            onClick={onClose}
            className="flex-1 px-4 py-2 bg-slate-100 dark:bg-[#1a1a2e] text-slate-700 dark:text-slate-300 rounded-lg hover:bg-slate-200 dark:hover:bg-[#2a2a3e] transition-colors font-medium"
          >
            {t("common.actions.cancel", "Cancel")}
          </button>
          <button
            type="button"
            onClick={() => {
              onConfirm()
              onClose()
            }}
            className={`flex-1 px-4 py-2 text-white rounded-lg transition-colors font-medium ${confirmClasses}`}
          >
            {tr(confirmLabel)}
          </button>
        </div>
      </div>
    </Modal>
  )
}
