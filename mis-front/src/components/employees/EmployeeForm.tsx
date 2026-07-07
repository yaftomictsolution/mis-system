"use client";

import type { Dispatch, SetStateAction } from "react";
import { DocumentFileDropzone } from "@/components/documents/DocumentFileDropzone";
import { AnimatePresence, motion } from "framer-motion";
import { FormField } from "@/components/ui/FormField";
import type {
  EmployeeFormData,
  EmployeeStatus,
  SalaryType,
} from "@/components/employees/employee.types";

type EmployeeFormProps = {
  open: boolean;
  mode: "create" | "edit";
  value: EmployeeFormData;
  error?: string | null;
  submitting?: boolean;
  onChange: Dispatch<SetStateAction<EmployeeFormData>>;
  onCancel: () => void;
  onSubmit: () => void;
};

export default function EmployeeForm({
  open,
  mode,
  value,
  error,
  submitting = false,
  onChange,
  onCancel,
  onSubmit,
}: EmployeeFormProps) {
  const isEditing = mode === "edit";

  return (
    <AnimatePresence initial={false}>
      {open && (
        <motion.div
          initial={{ opacity: 0, height: 0, y: -8 }}
          animate={{ opacity: 1, height: "auto", y: 0 }}
          exit={{ opacity: 0, height: 0, y: -8 }}
          transition={{ duration: 0.25, ease: "easeOut" }}
          className="mb-6 overflow-hidden"
        >
          <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm dark:border-[#2a2a3e] dark:bg-[#12121a]">
            <h2 className="mb-4 text-lg font-semibold text-slate-900 dark:text-white">
              {isEditing ? "Update Employee" : "Create Employee"}
            </h2>

            <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-4">
              <FormField
                label="First name"
                value={value.first_name}
                onChange={(v) => onChange((p) => ({ ...p, first_name: String(v) }))}
                placeholder="First name"
                required
              />
              <FormField
                label="Last name"
                value={value.last_name}
                onChange={(v) => onChange((p) => ({ ...p, last_name: String(v) }))}
                placeholder="Last name"
                required
              />
              <FormField
                label="Job title"
                value={value.job_title}
                onChange={(v) => onChange((p) => ({ ...p, job_title: String(v) }))}
                placeholder="Job title"
                required
              />
              <FormField
                label="Biometric ID"
                value={value.biometric_user_id}
                onChange={(v) => onChange((p) => ({ ...p, biometric_user_id: String(v) }))}
                placeholder="Device user ID"
              />
              <FormField
                label="Salary Type"
                type="select"
                value={value.salary_type}
                onChange={(v) => onChange((p) => ({ ...p, salary_type: v as SalaryType }))}
                options={[
                  { value: "fixed", label: "fixed" },
                  { value: "daily", label: "daily" },
                  { value: "project", label: "project" },
                ]}
                required
              />
              <FormField
                label="Base Salary"
                type="number"
                value={value.base_salary}
                onChange={(v) => onChange((p) => ({ ...p, base_salary: Number(v) }))}
                placeholder="Base salary"
              />
              <FormField
                label="Salary Currency"
                type="select"
                value={value.salary_currency_code}
                onChange={(v) => onChange((p) => ({ ...p, salary_currency_code: String(v).toUpperCase() as "USD" | "AFN" }))}
                options={[
                  { value: "USD", label: "USD" },
                  { value: "AFN", label: "AFN" },
                ]}
                required
              />
              <FormField
                label="Salary Effective From"
                type="date"
                value={value.salary_effective_from}
                onChange={(v) => onChange((p) => ({ ...p, salary_effective_from: String(v) }))}
              />
              <FormField
                label="Salary Change Reason"
                type="textarea"
                value={value.salary_change_reason}
                onChange={(v) => onChange((p) => ({ ...p, salary_change_reason: String(v) }))}
                placeholder="Reason for salary setup/change"
                rows={3}
              />
              <FormField
                label="Address"
                value={ value.address}
                onChange={(v) => onChange((p) => ({ ...p, address: String(v) }))}
                placeholder="Address"
              />
              <FormField
                label="Email"
                type="email"
                value={value.email}
                onChange={(v) => onChange((p) => ({ ...p, email: String(v) }))}
              />
              <FormField
                label="Phone"
                type="number"
                value={value.phone}
                onChange={(v) => onChange((p) => ({ ...p, phone: Number(v) || 0 }))}
              />
              <FormField
                label="Status"
                type="select"
                value={value.status}
                onChange={(v) => onChange((p) => ({ ...p, status: String(v) as EmployeeStatus }))}
                options={[
                  { value: "active", label: "Active" },
                  { value: "resign", label: "Resigned" },
                ]}
              />
              <FormField
                label="Hire Date"
                type="date"
                value={value.hire_date}
                onChange={(v) => onChange((p) => ({ ...p, hire_date: String(v) }))}
              />
            </div>

            <div className="mt-6 rounded-xl border border-slate-200 bg-slate-50 p-4 dark:border-[#2a2a3e] dark:bg-[#0a0a0f]">
              <div>
                <h3 className="text-sm font-semibold text-slate-900 dark:text-white">Employee Documents</h3>
                <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
                  Attach contract files, ID documents, CVs, and other supporting employee documents.
                </p>
              </div>
              <DocumentFileDropzone
                files={value.attachment_files}
                onFilesChange={(files) => onChange((p) => ({ ...p, attachment_files: files }))}
                onRemoveFile={(index) =>
                  onChange((p) => ({
                    ...p,
                    attachment_files: p.attachment_files.filter((_, currentIndex) => currentIndex !== index),
                  }))
                }
                onClearFiles={() => onChange((p) => ({ ...p, attachment_files: [] }))}
                disabled={submitting}
                title="Drop employee documents here"
                subtitle="Drag and drop multiple employee files, or browse from your device."
                summaryTitle="Employee Attachment Summary"
                summaryText="Each file is linked to this employee and kept offline-first until it can sync."
                summaryDetails={[
                  { label: "Files Ready", value: String(value.attachment_files.length) },
                  { label: "Mode", value: "Offline-first document storage" },
                ]}
                emptyStateText="No employee documents selected yet."
              />
            </div>

            {error && <p className="mt-3 text-sm text-red-600">{error}</p>}

            <div className="mt-4 flex justify-end gap-3">
              <button
                type="button"
                onClick={onCancel}
                className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-100 dark:border-slate-600 dark:text-slate-200 dark:hover:bg-[#1a1a2e]"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={submitting}
                onClick={onSubmit}
                className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-60"
              >
                {submitting ? (isEditing ? "Updating..." : "Saving...") : isEditing ? "Update Employee" : "Add Employee"}
              </button>
            </div>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
