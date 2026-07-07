"use client";

import { FormField } from "@/components/ui/FormField";
import { useLanguage } from "../../../app/context/LanguageContext";
import { CRM_MESSAGE_TYPE_OPTIONS } from "@/modules/crm/crm-message-types";

export type CrmFormData = {
  customer_id: string;
  channel: "email" | "sms";
  message_type: string;
};

type CustomerOption = {
  id: number;
  label: string;
};

type Props = {
  value: CrmFormData;
  customers: CustomerOption[];
  saving: boolean;
  onChange: (next: CrmFormData) => void;
  onSubmit: () => void;
};

export function CrmMessageForm({ value, customers, saving, onChange, onSubmit }: Props) {
  const { tr } = useLanguage();

  return (
    <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm dark:border-[#2a2a3e] dark:bg-[#12121a]">
      <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
        <FormField
          label="Customer"
          type="select"
          value={value.customer_id}
          onChange={(next) => onChange({ ...value, customer_id: String(next) })}
          options={[
            { value: "", label: "Select customer" },
            ...customers.map((item) => ({ value: String(item.id), label: item.label })),
          ]}
          required
        />
        <FormField
          label="Channel"
          type="select"
          value={value.channel}
          onChange={(next) => onChange({ ...value, channel: String(next) === "sms" ? "sms" : "email" })}
          options={[
            { value: "email", label: "Email" },
            { value: "sms", label: "SMS" },
          ]}
          required
        />
        <FormField
          label="Message Type"
          type="select"
          value={value.message_type}
          onChange={(next) => onChange({ ...value, message_type: String(next) })}
          options={CRM_MESSAGE_TYPE_OPTIONS.map((option) => ({
            value: option.value,
            label: option.label,
          }))}
          placeholder="Select message type"
          required
        />
      </div>
      <p className="mt-3 text-sm text-slate-500 dark:text-slate-400">
        {tr("The selected email type will appear clearly in the subject and message so the customer understands why it was sent.")}
      </p>
      <div className="mt-4 flex justify-end">
        <button
          type="button"
          onClick={onSubmit}
          disabled={saving}
          className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-blue-700 disabled:opacity-60"
        >
          {saving ? tr("Sending...") : tr("Send Message")}
        </button>
      </div>
    </div>
  );
}
