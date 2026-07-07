"use client";

import { useMemo, useState } from "react";
import { Check, ChevronLeft, ChevronRight } from "lucide-react";
import { FormField } from "@/components/ui/FormField";
import { DocumentFileDropzone } from "@/components/documents/DocumentFileDropzone";
import { useLanguage } from "../../../app/context/LanguageContext";

type CustomerStatus = "Active" | "VIP" | "Inactive";
type CustomerStepKey = "profile" | "buyerResidence" | "representative" | "attachments";

type CustomerStep = {
  key: CustomerStepKey;
  title: string;
  description: string;
};

export type CustomerFormValues = {
  first_name: string;
  father_name: string;
  grandfather_name: string;
  job_title: string;
  tazkira_number: string;
  phone_primary: string;
  phone_secondary: string;
  email: string;
  address: string;
  status: CustomerStatus;
  current_area: string;
  current_district: string;
  current_province: string;
  original_area: string;
  original_district: string;
  original_province: string;
  representative_name: string;
  representative_father_name: string;
  representative_grandfather_name: string;
  representative_job_title: string;
  representative_relationship: string;
  representative_phone: string;
  representative_tazkira_number: string;
  representative_current_area: string;
  representative_current_district: string;
  representative_current_province: string;
  representative_original_area: string;
  representative_original_district: string;
  representative_original_province: string;
  customer_photo_file: File | null;
  representative_photo_file: File | null;
  attachment_file: File | null;
};

type CustomerFormProps = {
  initial?: Partial<CustomerFormValues>;
  submitLabel?: string;
  showPhotoFields?: boolean;
  onCancel?: () => void;
  onSubmit: (values: CustomerFormValues) => Promise<void> | void;
};

const DEFAULT_VALUES: CustomerFormValues = {
  first_name: "",
  father_name: "",
  grandfather_name: "",
  job_title: "",
  tazkira_number: "",
  phone_primary: "",
  phone_secondary: "",
  email: "",
  address: "",
  status: "Active",
  current_area: "",
  current_district: "",
  current_province: "",
  original_area: "",
  original_district: "",
  original_province: "",
  representative_name: "",
  representative_father_name: "",
  representative_grandfather_name: "",
  representative_job_title: "",
  representative_relationship: "",
  representative_phone: "",
  representative_tazkira_number: "",
  representative_current_area: "",
  representative_current_district: "",
  representative_current_province: "",
  representative_original_area: "",
  representative_original_district: "",
  representative_original_province: "",
  customer_photo_file: null,
  representative_photo_file: null,
  attachment_file: null,
};

const STATUS_OPTIONS = [
  { value: "Active", label: "Active" },
  { value: "VIP", label: "VIP" },
  { value: "Inactive", label: "Inactive" },
] as const;

function buildSteps(showPhotoFields: boolean): CustomerStep[] {
  return [
    {
      key: "profile",
      title: "Profile",
      description: "Basic buyer identity, contact details, and status.",
    },
    {
      key: "buyerResidence",
      title: "Buyer Residence",
      description: "Current and original address information for the buyer.",
    },
    {
      key: "representative",
      title: "Representative",
      description: "Representative identity and residence details, if applicable.",
    },
    {
      key: "attachments",
      title: "Attachments",
      description: showPhotoFields
        ? "Optional deed photos and supporting customer attachment."
        : "Optional customer attachment using drag and drop.",
    },
  ];
}

function UploadField({
  label,
  file,
  onChange,
}: {
  label: string;
  file: File | null;
  onChange: (file: File | null) => void;
}) {
  const { tr } = useLanguage();

  return (
    <div className="space-y-1.5">
      <label className="block text-sm font-medium text-slate-700 dark:text-slate-300">{tr(label)}</label>
      <input
        type="file"
        accept=".pdf,.jpg,.jpeg,.png,.doc,.docx"
        onChange={(event) => onChange(event.target.files?.[0] ?? null)}
        className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-900 dark:border-[#2a2a3e] dark:bg-[#0a0a0f] dark:text-white"
      />
      {file ? <p className="text-xs text-slate-500 dark:text-slate-400">{file.name}</p> : null}
    </div>
  );
}

function SectionTitle({ title, subtitle }: { title: string; subtitle?: string }) {
  const { tr } = useLanguage();

  return (
    <div className="md:col-span-2">
      <div className="rounded-xl border border-slate-200/80 bg-slate-50/80 px-4 py-3 dark:border-[#2a2a3e] dark:bg-[#0a0a0f]">
        <h3 className="text-sm font-semibold text-slate-900 dark:text-white">{tr(title)}</h3>
        {subtitle ? <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">{tr(subtitle)}</p> : null}
      </div>
    </div>
  );
}

function StepPill({
  step,
  index,
  active,
  complete,
  clickable,
  onClick,
}: {
  step: CustomerStep;
  index: number;
  active: boolean;
  complete: boolean;
  clickable: boolean;
  onClick: () => void;
}) {
  const { tr } = useLanguage();

  return (
    <button
      type="button"
      onClick={onClick}
      disabled={!clickable}
      className={`flex min-w-[180px] flex-1 items-start gap-3 rounded-2xl border px-4 py-3 text-left transition ${
        active
          ? "border-blue-500 bg-blue-50 text-blue-900 shadow-sm dark:border-blue-400 dark:bg-blue-500/10 dark:text-blue-100"
          : complete
            ? "border-emerald-200 bg-emerald-50 text-emerald-900 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-100"
            : "border-slate-200 bg-white text-slate-700 dark:border-[#2a2a3e] dark:bg-[#12121a] dark:text-slate-300"
      } ${clickable ? "cursor-pointer" : "cursor-default opacity-80"}`}
    >
      <span
        className={`mt-0.5 flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-full border text-sm font-semibold ${
          active
            ? "border-blue-500 bg-blue-500 text-white dark:border-blue-400 dark:bg-blue-400 dark:text-slate-950"
            : complete
              ? "border-emerald-500 bg-emerald-500 text-white"
              : "border-slate-300 bg-slate-50 text-slate-500 dark:border-[#3a3a52] dark:bg-[#0a0a0f] dark:text-slate-400"
        }`}
      >
        {complete ? <Check size={16} /> : index + 1}
      </span>
      <span className="min-w-0">
        <span className="block text-sm font-semibold">{tr(step.title)}</span>
        <span className="mt-1 block text-xs text-slate-500 dark:text-slate-400">{tr(step.description)}</span>
      </span>
    </button>
  );
}

export default function CustomerForm({
  initial,
  submitLabel = "Save",
  showPhotoFields = true,
  onCancel,
  onSubmit,
}: CustomerFormProps) {
  const { tr } = useLanguage();
  const [values, setValues] = useState<CustomerFormValues>({
    ...DEFAULT_VALUES,
    ...initial,
  });
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [currentStep, setCurrentStep] = useState(0);

  const steps = useMemo(() => buildSteps(showPhotoFields), [showPhotoFields]);
  const isLastStep = currentStep === steps.length - 1;

  const setField = (key: keyof CustomerFormValues, value: string | number | File | null) => {
    setValues((prev) => ({
      ...prev,
      [key]: value,
    }));
  };

  const validateStep = (stepKey: CustomerStepKey): string | null => {
    if (stepKey === "profile") {
      if (values.first_name.trim().length === 0) {
        return "Full name is required before continuing.";
      }
      if (values.phone_primary.trim().length === 0) {
        return "Primary phone number is required before continuing.";
      }
    }

    return null;
  };

  const moveToStep = (index: number) => {
    if (index < 0 || index >= steps.length) return;
    if (index <= currentStep) {
      setError(null);
      setCurrentStep(index);
      return;
    }

    for (let stepIndex = currentStep; stepIndex < index; stepIndex += 1) {
      const validationMessage = validateStep(steps[stepIndex].key);
      if (validationMessage) {
        setError(validationMessage);
        return;
      }
    }

    setError(null);
    setCurrentStep(index);
  };

  const handleNext = () => {
    const validationMessage = validateStep(steps[currentStep].key);
    if (validationMessage) {
      setError(validationMessage);
      return;
    }

    setError(null);
    setCurrentStep((prev) => Math.min(prev + 1, steps.length - 1));
  };

  const handlePrevious = () => {
    setError(null);
    setCurrentStep((prev) => Math.max(prev - 1, 0));
  };

  const handleSubmit = async () => {
    if (submitting) return;

    for (const step of steps) {
      const validationMessage = validateStep(step.key);
      if (validationMessage) {
        setError(validationMessage);
        setCurrentStep(steps.findIndex((item) => item.key === step.key));
        return;
      }
    }

    setSubmitting(true);
    setError(null);

    try {
      await onSubmit({
        ...values,
        first_name: values.first_name.trim(),
        father_name: values.father_name.trim(),
        grandfather_name: values.grandfather_name.trim(),
        job_title: values.job_title.trim(),
        tazkira_number: values.tazkira_number.trim(),
        phone_primary: values.phone_primary.trim(),
        phone_secondary: values.phone_secondary.trim(),
        email: values.email.trim(),
        address: values.address.trim(),
        current_area: values.current_area.trim(),
        current_district: values.current_district.trim(),
        current_province: values.current_province.trim(),
        original_area: values.original_area.trim(),
        original_district: values.original_district.trim(),
        original_province: values.original_province.trim(),
        representative_name: values.representative_name.trim(),
        representative_father_name: values.representative_father_name.trim(),
        representative_grandfather_name: values.representative_grandfather_name.trim(),
        representative_job_title: values.representative_job_title.trim(),
        representative_relationship: values.representative_relationship.trim(),
        representative_phone: values.representative_phone.trim(),
        representative_tazkira_number: values.representative_tazkira_number.trim(),
        representative_current_area: values.representative_current_area.trim(),
        representative_current_district: values.representative_current_district.trim(),
        representative_current_province: values.representative_current_province.trim(),
        representative_original_area: values.representative_original_area.trim(),
        representative_original_district: values.representative_original_district.trim(),
        representative_original_province: values.representative_original_province.trim(),
        status: values.status,
      });
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Could not save customer.");
    } finally {
      setSubmitting(false);
    }
  };

  const renderStepContent = () => {
    switch (steps[currentStep].key) {
      case "profile":
        return (
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <SectionTitle
              title="Buyer Identity"
              subtitle="These fields are used directly in the deed print layout and customer profile."
            />
            <FormField
              label="Full Name"
              value={values.first_name}
              onChange={(value) => setField("first_name", value)}
              required
            />
            <FormField
              label="Phone Number"
              value={values.phone_primary}
              onChange={(value) => setField("phone_primary", value)}
              required
            />
            <FormField
              label="Father Name"
              value={values.father_name}
              onChange={(value) => setField("father_name", value)}
            />
            <FormField
              label="Grandfather Name"
              value={values.grandfather_name}
              onChange={(value) => setField("grandfather_name", value)}
            />
            <FormField
              label="Job Title"
              value={values.job_title}
              onChange={(value) => setField("job_title", value)}
            />
            <FormField
              label="Tazkira Number"
              value={values.tazkira_number}
              onChange={(value) => setField("tazkira_number", value)}
            />
            <FormField
              label="Second Number"
              value={values.phone_secondary}
              onChange={(value) => setField("phone_secondary", value)}
            />
            <FormField
              label="Email Address"
              type="email"
              value={values.email}
              onChange={(value) => setField("email", value)}
            />
            <FormField
              label="Status"
              type="select"
              value={values.status}
              onChange={(value) => setField("status", value as CustomerStatus)}
              options={STATUS_OPTIONS.map((item) => ({ value: item.value, label: item.label }))}
              required
            />
            <div className="md:col-span-2">
              <FormField
                label="General Address / Notes"
                type="textarea"
                value={values.address}
                onChange={(value) => setField("address", value)}
                rows={3}
              />
            </div>
          </div>
        );
      case "buyerResidence":
        return (
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <SectionTitle title="Buyer Current Residence" subtitle="Current location details used in printed customer records." />
            <FormField
              label="Village / Nahia"
              value={values.current_area}
              onChange={(value) => setField("current_area", value)}
            />
            <FormField
              label="District / Wolaswali"
              value={values.current_district}
              onChange={(value) => setField("current_district", value)}
            />
            <div className="md:col-span-2">
              <FormField
                label="Province / Wilayat"
                value={values.current_province}
                onChange={(value) => setField("current_province", value)}
              />
            </div>

            <SectionTitle title="Buyer Original Residence" subtitle="Original hometown details for the buyer." />
            <FormField
              label="Village / Nahia"
              value={values.original_area}
              onChange={(value) => setField("original_area", value)}
            />
            <FormField
              label="District / Wolaswali"
              value={values.original_district}
              onChange={(value) => setField("original_district", value)}
            />
            <div className="md:col-span-2">
              <FormField
                label="Province / Wilayat"
                value={values.original_province}
                onChange={(value) => setField("original_province", value)}
              />
            </div>
          </div>
        );
      case "representative":
        return (
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <SectionTitle
              title="Buyer Representative"
              subtitle="Fill this when the deed should print the customer's wakil or representative details."
            />
            <FormField
              label="Representative Name"
              value={values.representative_name}
              onChange={(value) => setField("representative_name", value)}
            />
            <FormField
              label="Representative Phone"
              value={values.representative_phone}
              onChange={(value) => setField("representative_phone", value)}
            />
            <FormField
              label="Father Name"
              value={values.representative_father_name}
              onChange={(value) => setField("representative_father_name", value)}
            />
            <FormField
              label="Grandfather Name"
              value={values.representative_grandfather_name}
              onChange={(value) => setField("representative_grandfather_name", value)}
            />
            <FormField
              label="Job Title"
              value={values.representative_job_title}
              onChange={(value) => setField("representative_job_title", value)}
            />
            <FormField
              label="Relationship To Buyer"
              value={values.representative_relationship}
              onChange={(value) => setField("representative_relationship", value)}
            />
            <FormField
              label="Tazkira Number"
              value={values.representative_tazkira_number}
              onChange={(value) => setField("representative_tazkira_number", value)}
            />

            <SectionTitle title="Representative Current Residence" />
            <FormField
              label="Village / Nahia"
              value={values.representative_current_area}
              onChange={(value) => setField("representative_current_area", value)}
            />
            <FormField
              label="District / Wolaswali"
              value={values.representative_current_district}
              onChange={(value) => setField("representative_current_district", value)}
            />
            <div className="md:col-span-2">
              <FormField
                label="Province / Wilayat"
                value={values.representative_current_province}
                onChange={(value) => setField("representative_current_province", value)}
              />
            </div>

            <SectionTitle title="Representative Original Residence" />
            <FormField
              label="Village / Nahia"
              value={values.representative_original_area}
              onChange={(value) => setField("representative_original_area", value)}
            />
            <FormField
              label="District / Wolaswali"
              value={values.representative_original_district}
              onChange={(value) => setField("representative_original_district", value)}
            />
            <div className="md:col-span-2">
              <FormField
                label="Province / Wilayat"
                value={values.representative_original_province}
                onChange={(value) => setField("representative_original_province", value)}
              />
            </div>
          </div>
        );
      case "attachments":
        return (
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <SectionTitle
              title={showPhotoFields ? "Customer Attachments and Photos" : "Customer Attachment"}
              subtitle={
                showPhotoFields
                  ? "Optional deed photos and one supporting customer attachment."
                  : "Optional customer attachment using drag and drop or file browsing."
              }
            />
            {showPhotoFields ? (
              <>
                <UploadField
                  label="Buyer Photo"
                  file={values.customer_photo_file}
                  onChange={(file) => setField("customer_photo_file", file)}
                />
                <UploadField
                  label="Representative Photo"
                  file={values.representative_photo_file}
                  onChange={(file) => setField("representative_photo_file", file)}
                />
              </>
            ) : null}
            <div className="md:col-span-2">
              <DocumentFileDropzone
                files={values.attachment_file ? [values.attachment_file] : []}
                onFilesChange={(files) => setField("attachment_file", files[0] ?? null)}
                onRemoveFile={() => setField("attachment_file", null)}
                onClearFiles={() => setField("attachment_file", null)}
                multiple={false}
                accept=".pdf,.jpg,.jpeg,.png,.doc,.docx"
                showSummary={false}
                title="Drop attachment here"
                subtitle="Drag and drop a single attachment, or browse from your device."
                browseLabel="Browse Attachment"
                emptyStateText="No attachment selected yet."
              />
            </div>
          </div>
        );
      default:
        return null;
    }
  };

  return (
    <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm dark:border-[#2a2a3e] dark:bg-[#12121a]">
      <div className="mb-6 space-y-4">
        <div className="rounded-2xl border border-slate-200 bg-slate-50/70 px-4 py-4 dark:border-[#2a2a3e] dark:bg-[#0a0a0f]">
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <div className="text-sm font-semibold text-slate-900 dark:text-white">
                {tr(`Step ${currentStep + 1} of ${steps.length}`)}
              </div>
              <div className="mt-1 text-sm text-slate-500 dark:text-slate-400">{tr(steps[currentStep].description)}</div>
            </div>
            <div className="text-xs font-medium uppercase tracking-wide text-slate-500 dark:text-slate-400">
              {tr("Customer Registration Wizard")}
            </div>
          </div>
        </div>

        <div className="flex flex-wrap gap-3">
          {steps.map((step, index) => (
            <StepPill
              key={step.key}
              step={step}
              index={index}
              active={currentStep === index}
              complete={index < currentStep}
              clickable={index <= currentStep}
              onClick={() => moveToStep(index)}
            />
          ))}
        </div>
      </div>

      {renderStepContent()}

      {error ? <div className="mt-5 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{tr(error)}</div> : null}

      <div className="mt-6 flex flex-col gap-3 border-t border-slate-200 pt-5 dark:border-[#2a2a3e] sm:flex-row sm:items-center sm:justify-between">
        <div className="text-xs text-slate-500 dark:text-slate-400">
          {tr("You can move back at any time. Required fields are enforced before submission.")}
        </div>
        <div className="flex flex-wrap justify-end gap-3">
          {onCancel ? (
            <button
              type="button"
              onClick={onCancel}
              className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-100 dark:border-[#2a2a3e] dark:text-slate-200 dark:hover:bg-[#1a1a2e]"
            >
              {tr("Cancel")}
            </button>
          ) : null}
          {currentStep > 0 ? (
            <button
              type="button"
              onClick={handlePrevious}
              className="inline-flex items-center gap-2 rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-100 dark:border-[#2a2a3e] dark:text-slate-200 dark:hover:bg-[#1a1a2e]"
            >
              <ChevronLeft size={16} />
              {tr("Previous")}
            </button>
          ) : null}
          {!isLastStep ? (
            <button
              type="button"
              onClick={handleNext}
              className="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-blue-700"
            >
              {tr("Next")}
              <ChevronRight size={16} />
            </button>
          ) : (
            <button
              type="button"
              disabled={submitting}
              onClick={() => {
                void handleSubmit();
              }}
              className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {submitting ? tr("Saving...") : tr(submitLabel)}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
