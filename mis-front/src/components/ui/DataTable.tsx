'use client'

import { Fragment, useMemo, useState } from 'react'
import { motion, AnimatePresence } from 'framer-motion'
import { Edit2, Trash2, Eye, ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight, Search, Minus, Plus } from 'lucide-react'
import type { MouseEvent, ReactNode } from 'react'
import { useLanguage } from "../../../app/context/LanguageContext";

export interface Column<T> {
  key: keyof T | string
  label: string
  render?: (item: T) => ReactNode
  sortable?: boolean
}

interface DataTableProps<T extends Record<string, unknown>> {
  columns: Column<T>[]
  data: T[]
  onEdit?: (item: T) => void
  onDelete?: (item: T) => void
  canDelete?: (item: T) => boolean
  onView?: (item: T) => void
  expandableRows?: boolean
  renderExpandedRow?: (item: T) => ReactNode
  mobileStack?: boolean
  stackAt?: 'md' | 'xl'
  searchable?: boolean
  searchKeys?: (keyof T | string)[]
  pageSize?: number
  loading?: boolean
  compact?: boolean
  noHorizontalScroll?: boolean
}

function translateRenderableValue(
  value: ReactNode,
  tr: (text: string) => string
): ReactNode {
  if (typeof value === "string") {
    return tr(value)
  }

  return value
}

function shouldIgnoreRowToggle(event: MouseEvent<HTMLElement>): boolean {
  const target = event.target;
  if (!(target instanceof Element)) {
    return false;
  }

  return Boolean(
    target.closest(
      'button, a, input, select, textarea, label, summary, [role="button"], [data-row-click-ignore="true"]'
    )
  );
}

export function DataTable<T extends Record<string, unknown>>({
  columns,
  data,
  onEdit,
  onDelete,
  canDelete,
  onView,
  expandableRows = false,
  renderExpandedRow,
  mobileStack = false,
  stackAt = 'md',
  searchable = true,
  searchKeys,
  pageSize = 10,
  loading = false,
  compact = false,
  noHorizontalScroll = false,
}: DataTableProps<T>) {
  const { isDari, t, tr } = useLanguage()
  const [searchTerm, setSearchTerm] = useState('')
  const [currentPage, setCurrentPage] = useState(1)
  const [expandedRows, setExpandedRows] = useState<Set<string>>(new Set())
  const itemsPerPage = pageSize
  const PreviousIcon = isDari ? ChevronRight : ChevronLeft
  const NextIcon = isDari ? ChevronLeft : ChevronRight
  const FirstIcon = isDari ? ChevronsRight : ChevronsLeft
  const LastIcon = isDari ? ChevronsLeft : ChevronsRight

  const filteredData = data.filter((item) => {
    if (!searchTerm || !searchKeys) return true
    return searchKeys.some((key) =>
      String(item[key as keyof T] ?? '').toLowerCase().includes(searchTerm.toLowerCase())
    )
  })

  const totalPages = Math.max(1, Math.ceil(filteredData.length / itemsPerPage))
  const safeCurrentPage = Math.min(Math.max(1, currentPage), totalPages)
  const paginatedData = filteredData.slice(
    (safeCurrentPage - 1) * itemsPerPage,
    safeCurrentPage * itemsPerPage
  )

  const rowKey = (item: T, idx: number): string => {
    const id = item.id
    if (typeof id === 'string' || typeof id === 'number') {
      return String(id)
    }

    const uuid = item.uuid
    if (typeof uuid === 'string' || typeof uuid === 'number') {
      return String(uuid)
    }

    return `row-${idx}`
  }

  const hasActions = Boolean(onEdit || onDelete || onView)
  const canExpand = Boolean(expandableRows && renderExpandedRow)
  const showSkeleton = loading && data.length === 0
  const totalColumns = columns.length + (hasActions ? 1 : 0) + (canExpand ? 1 : 0)
  const interactiveRowClass = useMemo(
    () => (canExpand ? 'cursor-pointer' : ''),
    [canExpand]
  )

  const toggleRow = (key: string): void => {
    setExpandedRows((prev) => {
      const next = new Set(prev)
      if (next.has(key)) {
        next.delete(key)
      } else {
        next.add(key)
      }
      return next
    })
  }

  const tableTextClass = compact ? 'text-xs' : 'text-sm'
  const headerCellClass = compact ? 'px-3 py-3' : 'px-6 py-4'
  const bodyCellClass = compact ? 'px-3 py-3' : 'px-6 py-4'
  const actionsCellClass = compact ? 'px-3 py-3 text-right' : 'px-6 py-4 text-right'
  const expandWidthClass = mobileStack
    ? stackAt === 'xl' ? (compact ? 'w-full xl:w-10' : 'w-full xl:w-12') : (compact ? 'w-full md:w-10' : 'w-full md:w-12')
    : compact ? 'w-10' : 'w-12'
  const expandCellClass = `${expandWidthClass} ${compact ? 'px-2 py-3' : 'px-3 py-4'} text-center`
  const whiteSpaceClass = noHorizontalScroll ? 'whitespace-normal break-words' : 'whitespace-nowrap'
  const overflowClass = noHorizontalScroll ? '' : 'overflow-x-auto'
  const tableLayoutClass = noHorizontalScroll ? 'table-fixed' : ''
  const tableAlignClass = isDari ? 'text-right' : 'text-left'
  const stackClasses = stackAt === 'xl' ? {
    head: 'xl:table-header-group', body: 'xl:table-row-group',
    row: 'xl:mb-0 xl:rounded-none xl:border-0 xl:bg-transparent xl:p-0 xl:shadow-none xl:table-row',
    cell: 'xl:table-cell xl:border-0', block: 'xl:block', label: 'xl:hidden', value: 'xl:text-start',
    expanded: 'xl:rounded-none xl:border-0 xl:table-row', emptyRow: 'xl:table-row', emptyCell: 'xl:table-cell',
  } : {
    head: 'md:table-header-group', body: 'md:table-row-group',
    row: 'md:mb-0 md:rounded-none md:border-0 md:bg-transparent md:p-0 md:shadow-none md:table-row',
    cell: 'md:table-cell md:border-0', block: 'md:block', label: 'md:hidden', value: 'md:text-start',
    expanded: 'md:rounded-none md:border-0 md:table-row', emptyRow: 'md:table-row', emptyCell: 'md:table-cell',
  }
  const theadClass = mobileStack
    ? `theme-panel-soft hidden ${stackClasses.head} bg-slate-50 dark:bg-[#0a0a0f] text-slate-500 dark:text-slate-400 uppercase tracking-wider text-xs font-semibold`
    : 'theme-panel-soft bg-slate-50 dark:bg-[#0a0a0f] text-slate-500 dark:text-slate-400 uppercase tracking-wider text-xs font-semibold'
  const tbodyClass = mobileStack
    ? `block divide-y divide-slate-200 dark:divide-[#2a2a3e] ${stackClasses.body}`
    : 'divide-y divide-slate-200 dark:divide-[#2a2a3e]'
  const rowClass = mobileStack
    ? `group mb-3 block rounded-2xl border border-slate-200 bg-white/95 p-2 shadow-[0_16px_30px_-26px_rgba(15,23,42,0.35)] hover:bg-slate-50 transition-colors dark:border-[#2a2a3e] dark:bg-[#12121a] dark:hover:bg-[#1a1a2e] dark:shadow-none ${stackClasses.row} ${interactiveRowClass}`
    : `hover:bg-slate-50 dark:hover:bg-[#1a1a2e] transition-colors group ${interactiveRowClass}`
  const expandCellMobileClass = mobileStack
    ? `block border-b border-slate-100 dark:border-[#2a2a3e] ${stackClasses.cell}`
    : ''
  const bodyCellMobileClass = mobileStack
    ? `block border-b border-slate-100 dark:border-[#2a2a3e] ${stackClasses.cell}`
    : ''
  const actionsCellMobileClass = mobileStack
    ? `block border-b-0 ${stackClasses.emptyCell}`
    : ''

  return (
    <div
      className="data-table-frame theme-panel bg-white dark:bg-[#12121a] rounded-2xl shadow-sm border border-slate-200 dark:border-[#2a2a3e] overflow-hidden"
      aria-busy={loading}
      data-refreshing={loading && !showSkeleton}
    >
      {searchable && (
        <div className="data-table-toolbar theme-panel-soft p-4 border-b border-slate-200 dark:border-[#2a2a3e]">
          <div className="relative max-w-sm">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
            <input
              type="text"
              placeholder={t('common.actions.searchPlaceholder', 'Search...')}
              value={searchTerm}
              onChange={(e) => {
                setSearchTerm(e.target.value)
                setCurrentPage(1)
              }}
              className="theme-input w-full pl-10 pr-4 py-2 bg-slate-50 dark:bg-[#0a0a0f] border border-slate-200 dark:border-[#2a2a3e] rounded-xl text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500/40"
            />
          </div>
        </div>
      )}
      {loading && <p className="sr-only" role="status">{t('common.table.loadingData', 'Loading data...')}</p>}
      <div className={overflowClass}>
        <table className={`w-full ${tableAlignClass} ${tableTextClass} ${tableLayoutClass}`}>
          <thead className={`data-table-header ${theadClass}`}>
            <tr>
              {canExpand && <th className={expandCellClass}> </th>}
              {columns.map((col, idx) => (
                <th key={idx} className={headerCellClass}>
                  {tr(col.label)}
                </th>
              ))}
              {hasActions && <th className={`${headerCellClass} text-right`}>{t('common.actions.actions', 'Actions')}</th>}
            </tr>
          </thead>
          <tbody className={tbodyClass}>
            {showSkeleton && Array.from({ length: Math.min(5, itemsPerPage) }, (_, rowIndex) => (
              <tr
                key={`skeleton-${rowIndex}`}
                aria-hidden="true"
                data-compact={compact}
                className={`data-table-skeleton-row ${rowClass}`}
              >
                {canExpand && (
                  <td className={`${expandCellClass} ${expandCellMobileClass}`}>
                    <span className="data-table-skeleton-line data-table-skeleton-expand mx-auto" />
                  </td>
                )}
                {columns.map((column, columnIndex) => (
                  <td key={String(column.key)} className={`data-table-skeleton-cell ${bodyCellClass} ${bodyCellMobileClass}`}>
                    <div className={mobileStack ? `flex items-center justify-between gap-6 ${stackClasses.block}` : ''}>
                      {mobileStack && <span className={`w-[28%] shrink-0 ${stackClasses.label}`}><span className="data-table-skeleton-line data-table-skeleton-mobile-label" /></span>}
                      <div className={mobileStack ? 'min-w-0 flex-1' : 'data-table-skeleton-value'}>
                        <span className="data-table-skeleton-line" style={{ width: `${[76, 54, 66, 44][(rowIndex + columnIndex) % 4]}%` }} />
                        {columnIndex === 0 && <span className="data-table-skeleton-line data-table-skeleton-secondary" />}
                      </div>
                    </div>
                  </td>
                ))}
                {hasActions && (
                  <td className={`${actionsCellClass} ${actionsCellMobileClass}`}>
                    <div className="flex justify-end gap-2">
                      {Array.from({ length: Number(Boolean(onView)) + Number(Boolean(onEdit)) + Number(Boolean(onDelete)) }, (_, index) => (
                        <span key={index} className="data-table-skeleton-line data-table-skeleton-action" />
                      ))}
                    </div>
                  </td>
                )}
              </tr>
            ))}
            <AnimatePresence mode="popLayout">
              {paginatedData.map((item, idx) => {
                const key = rowKey(item, idx)
                const isExpanded = expandedRows.has(key)

                return (
                  <Fragment key={key}>
                    <motion.tr
                      initial={{ opacity: 0 }}
                      animate={{ opacity: 1 }}
                      exit={{ opacity: 0 }}
                      layout
                      className={`data-table-row ${rowClass}`}
                      onClick={
                        canExpand
                          ? (event) => {
                              if (shouldIgnoreRowToggle(event)) {
                                return
                              }
                              toggleRow(key)
                            }
                          : undefined
                      }
                    >
                      {canExpand && (
                        <td className={`${expandCellClass} ${expandCellMobileClass}`}>
                          <div className={mobileStack ? `flex items-center justify-between gap-3 ${stackClasses.block}` : ''}>
                            {mobileStack && (
                              <span className={`text-[11px] font-semibold uppercase tracking-wide text-slate-500 ${stackClasses.label}`}>
                                {t('common.actions.details', 'Details')}
                              </span>
                            )}
                            <button
                              type="button"
                              data-row-click-ignore="true"
                              onClick={() => toggleRow(key)}
                              className="inline-flex h-7 w-7 items-center justify-center rounded-full border border-slate-300 text-slate-600 transition-colors hover:bg-slate-100 dark:border-[#2a2a3e] dark:text-slate-300 dark:hover:bg-[#1a1a2e]"
                              title={isExpanded ? tr('Collapse row') : tr('Expand row')}
                              aria-label={isExpanded ? tr('Collapse row') : tr('Expand row')}
                              aria-expanded={isExpanded}
                            >
                              {isExpanded ? <Minus size={14} /> : <Plus size={14} />}
                            </button>
                          </div>
                        </td>
                      )}
                      {columns.map((col, colIdx) => {
                        const rawValue = col.render ? col.render(item) : item[col.key as keyof T]
                        const localizedValue =
                          typeof rawValue === 'string'
                            ? tr(rawValue)
                            : rawValue === null || rawValue === undefined
                              ? ''
                              : typeof rawValue === 'number'
                                ? String(rawValue)
                                : translateRenderableValue(rawValue as ReactNode, tr)

                        return (
                        <td key={colIdx} className={`${bodyCellClass} ${bodyCellMobileClass} text-slate-700 dark:text-slate-300 ${whiteSpaceClass}`}>
                          {mobileStack ? (
                            <div className={`flex items-start justify-between gap-3 ${stackClasses.block}`}>
                              <span className={`min-w-0 flex-1 text-[11px] font-semibold uppercase tracking-wide text-slate-500 ${stackClasses.label}`}>
                                {tr(col.label)}
                              </span>
                              <div className={`min-w-0 flex-1 text-end ${stackClasses.value}`}>
                                {localizedValue}
                              </div>
                            </div>
                          ) : (
                            localizedValue
                          )}
                        </td>
                      )})}
                      {hasActions && (
                        <td className={`${actionsCellClass} ${actionsCellMobileClass}`}>
                          <div className={mobileStack ? `flex items-start justify-between gap-3 ${stackClasses.block}` : ''}>
                            {mobileStack && (
                              <span className={`text-[11px] font-semibold uppercase tracking-wide text-slate-500 ${stackClasses.label}`}>
                                {t('common.actions.actions', 'Actions')}
                              </span>
                            )}
                            <div className="flex items-center justify-end gap-2 opacity-100 transition-opacity md:opacity-0 md:group-hover:opacity-100">
                            {onView && (
                              <button
                                type="button"
                                data-row-click-ignore="true"
                                onClick={() => onView(item)}
                                className="p-1.5 text-blue-600 dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-500/10 rounded-lg transition-colors"
                                title={t('common.actions.view', 'View')}
                              >
                                <Eye size={16} />
                              </button>
                            )}
                            {onEdit && (
                              <button
                                type="button"
                                data-row-click-ignore="true"
                                onClick={() => onEdit(item)}
                                className="p-1.5 text-amber-600 dark:text-amber-400 hover:bg-amber-50 dark:hover:bg-amber-500/10 rounded-lg transition-colors"
                                title={t('common.actions.edit', 'Edit')}
                              >
                                <Edit2 size={16} />
                              </button>
                            )}
                            {onDelete && (canDelete ? canDelete(item) : true) && (
                              <button
                                type="button"
                                data-row-click-ignore="true"
                                onClick={() => onDelete(item)}
                                className="p-1.5 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-500/10 rounded-lg transition-colors"
                                title={t('common.actions.delete', 'Delete')}
                              >
                                <Trash2 size={16} />
                              </button>
                            )}
                            </div>
                          </div>
                        </td>
                      )}
                    </motion.tr>
                    {canExpand && isExpanded && (
                      <tr className={`theme-panel-soft bg-slate-50/70 dark:bg-[#0f111a] ${mobileStack ? `block rounded-2xl border border-slate-200 dark:border-[#2a2a3e] ${stackClasses.expanded}` : ''}`}>
                        <td colSpan={totalColumns} className={`${compact ? 'px-3 py-3' : 'px-6 py-4'} ${mobileStack ? `block ${stackClasses.emptyCell}` : ''}`}>
                          {renderExpandedRow?.(item)}
                        </td>
                      </tr>
                    )}
                  </Fragment>
                )
              })}
            </AnimatePresence>
            {!loading && paginatedData.length === 0 && (
              <tr className={mobileStack ? `block ${stackClasses.emptyRow}` : ''}>
                <td colSpan={totalColumns} className={`px-6 py-12 text-center text-slate-500 dark:text-slate-400 ${mobileStack ? `block ${stackClasses.emptyCell}` : ''}`}>
                  {t('common.table.noRecords', 'No records found')}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      <div className="data-table-footer theme-panel-soft p-4 border-t border-slate-200 dark:border-[#2a2a3e] flex flex-col gap-3 bg-slate-50 dark:bg-[#0a0a0f] sm:flex-row sm:items-center sm:justify-between">
        <span className="text-sm text-slate-500 dark:text-slate-400">
          {loading
            ? t('common.table.loadingData', 'Loading data...')
            : t('common.table.showingEntries', 'Showing {{from}} to {{to}} of {{total}} entries', {
                count: filteredData.length,
                params: {
                  from: Math.min((safeCurrentPage - 1) * itemsPerPage + 1, filteredData.length),
                  to: Math.min(safeCurrentPage * itemsPerPage, filteredData.length),
                  total: filteredData.length,
                },
              })}
        </span>
        <div className="flex gap-2">
          <button
            type="button"
            title={t('common.table.firstPage', 'First page')}
            aria-label={t('common.table.firstPage', 'First page')}
            onClick={() => setCurrentPage(1)}
            disabled={showSkeleton || safeCurrentPage === 1}
            className="theme-input p-2 rounded-xl border border-slate-200 dark:border-[#2a2a3e] text-slate-600 dark:text-slate-400 hover:bg-white dark:hover:bg-[#1a1a2e] disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
          >
            <FirstIcon size={16} />
          </button>
          <button
            type="button"
            onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
            disabled={showSkeleton || safeCurrentPage === 1}
            title={t('common.table.previousPage', 'Previous page')}
            aria-label={t('common.table.previousPage', 'Previous page')}
            className="theme-input p-2 rounded-xl border border-slate-200 dark:border-[#2a2a3e] text-slate-600 dark:text-slate-400 hover:bg-white dark:hover:bg-[#1a1a2e] disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
          >
            <PreviousIcon size={16} />
          </button>
          <button
            type="button"
            onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
            disabled={showSkeleton || safeCurrentPage >= totalPages}
            title={t('common.table.nextPage', 'Next page')}
            aria-label={t('common.table.nextPage', 'Next page')}
            className="theme-input p-2 rounded-xl border border-slate-200 dark:border-[#2a2a3e] text-slate-600 dark:text-slate-400 hover:bg-white dark:hover:bg-[#1a1a2e] disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
          >
            <NextIcon size={16} />
          </button>
          <button
            type="button"
            title={t('common.table.lastPage', 'Last page')}
            aria-label={t('common.table.lastPage', 'Last page')}
            onClick={() => setCurrentPage(totalPages)}
            disabled={showSkeleton || safeCurrentPage >= totalPages}
            className="theme-input p-2 rounded-xl border border-slate-200 dark:border-[#2a2a3e] text-slate-600 dark:text-slate-400 hover:bg-white dark:hover:bg-[#1a1a2e] disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
          >
            <LastIcon size={16} />
          </button>
        </div>
      </div>
    </div>
  )
}
