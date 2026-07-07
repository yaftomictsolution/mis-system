'use client'

import { useLanguage } from "../../../app/context/LanguageContext";

interface Option {
  value: string | number
  label: string
}

interface FormFieldProps {
  label: string
  type?: 'text' | 'email' | 'number' | 'select' | 'textarea' | 'date' | 'password'
  value: string | number
  onChange: (value: string | number) => void
  error?: string
  options?: Option[]
  placeholder?: string
  required?: boolean
  rows?: number
  disabled?: boolean
}

const baseInputClasses =
  'theme-input w-full px-4 py-2.5 rounded-xl bg-slate-50 dark:bg-[#0a0a0f] border border-slate-200 dark:border-[#2a2a3e] text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500/40 focus:border-blue-400 transition-all placeholder:text-slate-400 dark:placeholder:text-slate-600'

export function FormField({
  label,
  type = 'text',
  value,
  onChange,
  error,
  options,
  placeholder,
  required,
  rows = 3,
  disabled = false,
}: FormFieldProps) {
  const { t, tr } = useLanguage()
  const inputClasses = `${baseInputClasses} ${disabled ? 'cursor-not-allowed opacity-60' : ''}`
  const translatedLabel = tr(label)
  const translatedPlaceholder = placeholder ? tr(placeholder) : undefined
  const translatedError = error ? tr(error) : undefined

  return (
    <div className="space-y-1.5">
      <label className="block text-sm font-medium text-slate-700 dark:text-slate-300">
        {translatedLabel} {required && <span className="text-red-500">*</span>}
      </label>
      {type === 'select' ? (
        <div className="relative">
          <select
            value={value}
            onChange={(e) => onChange(e.target.value)}
            className={`${inputClasses} appearance-none ${disabled ? '' : 'cursor-pointer'}`}
            disabled={disabled}
          >
            <option value="" disabled>
              {translatedPlaceholder || t("common.forms.selectOption", "Select an option")}
            </option>
            {options?.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {tr(opt.label)}
              </option>
            ))}
          </select>
          <div className="absolute right-4 top-1/2 -translate-y-1/2 pointer-events-none text-slate-500">
            <svg width="12" height="12" viewBox="0 0 12 12" fill="none" xmlns="http://www.w3.org/2000/svg">
              <path d="M2.5 4.5L6 8L9.5 4.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </div>
        </div>
      ) : type === 'textarea' ? (
        <textarea
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={translatedPlaceholder}
          rows={rows}
          className={inputClasses}
          disabled={disabled}
        />
      ) : (
        <input
          type={type}
          value={value}
          onChange={(e) => onChange(type === 'number' ? Number(e.target.value) : e.target.value)}
          placeholder={translatedPlaceholder}
          className={inputClasses}
          disabled={disabled}
        />
      )}
      {translatedError && <p className="text-xs text-red-500 mt-1">{translatedError}</p>}
    </div>
  )
}
