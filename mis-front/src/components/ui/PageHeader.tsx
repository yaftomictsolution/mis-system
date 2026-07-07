'use client'

import type { ReactNode } from 'react'
import { useLanguage } from "../../../app/context/LanguageContext";

interface PageHeaderProps {
  title: string
  subtitle?: string
  children?: ReactNode
}

export function PageHeader({ title, subtitle, children }: PageHeaderProps) {
  const { tr } = useLanguage()

  return (
    <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 mb-8">
      <div>
        <h1 className="page-header-title text-2xl sm:text-3xl font-bold text-slate-900 dark:text-white tracking-tight">{tr(title)}</h1>
        {subtitle && <p className="page-header-subtitle text-slate-500 dark:text-slate-400 mt-2 text-sm">{tr(subtitle)}</p>}
      </div>
      {children && <div className="flex gap-3">{children}</div>}
    </div>
  )
}
