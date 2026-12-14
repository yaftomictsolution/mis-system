"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Plus } from "lucide-react";
import Link from "next/link";
import { useSelector } from "react-redux";
import RequirePermission from "@/components/auth/RequirePermission";
import CustomerForm, { type CustomerFormValues } from "@/components/customers/CustomerForm";
import { PageHeader } from "@/components/ui/PageHeader";
import { Modal } from "@/components/ui/modal";
import { DataTable, type Column } from "@/components/ui/DataTable";
import { Badge } from "@/components/ui/Badge";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { CustomerAttachmentsSection } from "@/components/customers/CustomerAttachmentsSection";
import type { CustomerRow } from "@/db/localDB";
import {
  customerCreate,
  customerDelete,
  customersListLocal,
  customersPullToLocal,
  customerUpdate,
} from "@/modules/customers/customers.repo";
import { resolveOfflineImageSrc } from "@/lib/imageThumb";
import { hasAnyRole } from "@/lib/permissions";
import type { RootState } from "@/store/store";

const LOCAL_LIST_PAGE_SIZE = 200;
const TABLE_PAGE_SIZE = 10;

type CustomerStatus = "Active" | "VIP" | "Inactive";
type CustomerItem = CustomerRow & { status: CustomerStatus };

const STATUS_COLORS: Record<CustomerStatus, "blue" | "purple" | "slate"> = {
  Active: "blue",
  VIP: "purple",
  Inactive: "slate",
};

function buildInitials(value: string | null | undefined): string {
  return String(value ?? "")
    .split(" ")
    .filter(Boolean)
    .map((part) => part[0]?.toUpperCase())
    .join("")
    .slice(0, 2);
}

function PersonThumb({
  imageSrc,
  name,
}: {
  imageSrc: string | null;
  name: string | null | undefined;
}) {
  const initials = buildInitials(name);

  return imageSrc ? (
    <img
      src={imageSrc}
      alt={String(name ?? "").trim() || "Representative"}
      className="h-12 w-12 rounded-xl border border-slate-200 object-cover shadow-sm dark:border-[#2a2a3e]"
    />
  ) : (
    <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-slate-200 text-xs font-bold text-slate-600 dark:bg-[#2a2a3e] dark:text-slate-300">
      {initials || "--"}
    </div>
  );
}

function normalizeStatus(value: string | null | undefined): CustomerStatus {
  const status = (value ?? "").trim().toLowerCase();
  if (status === "vip") return "VIP";
  if (status === "inactive") return "Inactive";
  return "Active";
}

function toCustomerItem(row: CustomerRow): CustomerItem {
  return {
    ...row,
    status: normalizeStatus(row.status),
  };
}

function buildCustomerInitialValues(current: Partial<CustomerItem>): Partial<CustomerFormValues> {
  return {
    first_name: current.name ?? "",
    father_name: current.fname ?? "",
    grandfather_name: current.gname ?? "",
    job_title: current.job_title ?? "",
    tazkira_number: current.tazkira_number ?? "",
    phone_primary: current.phone ?? "",
    phone_secondary: current.phone1 ?? "",
    email: current.email ?? "",
    address: current.address ?? "",
    status: normalizeStatus(current.status),
    current_area: current.current_area ?? "",
    current_district: current.current_district ?? "",
    current_province: current.current_province ?? "",
    original_area: current.original_area ?? "",
    original_district: current.original_district ?? "",
    original_province: current.original_province ?? "",
    representative_name: current.representative_name ?? "",
    representative_father_name: current.representative_fname ?? "",
    representative_grandfather_name: current.representative_gname ?? "",
    representative_job_title: current.representative_job_title ?? "",
    representative_relationship: current.representative_relationship ?? "",
    representative_phone: current.representative_phone ?? "",
    representative_tazkira_number: current.representative_tazkira_number ?? "",
    representative_current_area: current.representative_current_area ?? "",
    representative_current_district: current.representative_current_district ?? "",
    representative_current_province: current.representative_current_province ?? "",
    representative_original_area: current.representative_original_area ?? "",
    representative_original_district: current.representative_original_district ?? "",
    representative_original_province: current.representative_original_province ?? "",
  };
}

export default function CustomersPage() {
  const user = useSelector((state: RootState) => state.auth.user);
  const isAdmin = hasAnyRole(user?.roles ?? [], "Admin");
  const canCreate = isAdmin || Boolean(user?.permissions?.includes("customers.create"));
  const canUpdate = isAdmin || Boolean(user?.permissions?.includes("customers.update"));
  const [data, setData] = useState<CustomerItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [isDeleteOpen, setIsDeleteOpen] = useState(false);
  const [current, setCurrent] = useState<Partial<CustomerItem>>({});

  const loadLocal = useCallback(async () => {
    const local = await customersListLocal({
      page: 1,
      pageSize: LOCAL_LIST_PAGE_SIZE,
    });
    setData(local.items.map(toCustomerItem));
  }, []);

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      await loadLocal();
      try {
        await customersPullToLocal();
      } catch {}
      await loadLocal();
    } finally {
      setLoading(false);
    }
  }, [loadLocal]);

    useEffect(() => {
      void refresh();
    }, [refresh]);

    useEffect(() => {
      const onSyncComplete = () => {
        void refresh();
      };
      window.addEventListener("sync:complete", onSyncComplete as EventListener);
      return () => {
        window.removeEventListener("sync:complete", onSyncComplete as EventListener);
      };
  }, [refresh]);

  const columns = useMemo<Column<CustomerItem>[]>(
    () => [
      {
        key: "name",
        label: "Customer",
        render: (item) => (
          <div>
            <div className="font-medium">{item.name}</div>
            <div className="text-xs text-slate-500">{item.email || "-"}</div>
          </div>
        ),
      },
      {
        key: "phone",
        label: "Phone",
        render: (item) => <div className="font-medium">{item.phone}</div>,
      },
      {
        key: "representative",
        label: "Representative",
        render: (item) => {
          const representativeName = String(item.representative_name ?? "").trim();
          const representativePhone = String(item.representative_phone ?? "").trim() || "-";
          const representativeRelationship = String(item.representative_relationship ?? "").trim() || "-";
          const representativeImageSrc = resolveOfflineImageSrc({
            representative_image_url: item.customer_representative_image_url,
          });
          if (!representativeName && !String(item.customer_representative_image_url ?? "").trim()) {
            return <div className="text-xs text-slate-500">No representative</div>;
          }
          return (
            <div className="flex min-w-[240px] items-start gap-3">
              <PersonThumb imageSrc={representativeImageSrc} name={representativeName || "Representative"} />
              <div className="min-w-0 space-y-1">
                <div className="text-sm font-medium text-slate-900 dark:text-white">
                  {representativeName || "Representative"}
                </div>
                <div className="text-xs text-slate-500">
                  <span className="font-medium text-slate-600 dark:text-slate-300">Phone:</span> {representativePhone}
                </div>
                <div className="text-xs text-slate-500">
                  <span className="font-medium text-slate-600 dark:text-slate-300">Relation:</span> {representativeRelationship}
                </div>
              </div>
            </div>
          );
        },
      },
      {
        key: "status",
        label: "Status",
        render: (item) => <Badge color={STATUS_COLORS[item.status]}>{item.status}</Badge>,
      },
      {
        key: "activity",
        label: "Activity",
        render: (item) => (
          <Link
            href={`/customers/${item.uuid}/activity`}
            className="inline-flex items-center rounded-lg border border-blue-200 px-3 py-1 text-xs font-medium text-blue-700 transition-colors hover:bg-blue-50"
          >
            View / Print
          </Link>
        ),
      },
    ],
    []
  );

  const handleDelete = useCallback(async () => {
    if (!current.uuid) return;
    try {
      await customerDelete(current.uuid);
      setCurrent({});
      await refresh();
    } catch (error) {
      console.error("Delete failed:", error);
    } 
  }, [current.uuid, refresh]);

  return (
    <RequirePermission permission={["customers.view", "customers.create", "customers.update"]}>
      <div className="mx-auto max-w-[1600px] p-6 lg:p-8">
      <PageHeader title="Customers" subtitle="Manage client relationships and profiles">
        {canCreate ? (
          <button
            type="button"
            onClick={() => {
              setCurrent({});
              setIsModalOpen(true);
            }}
            className="flex items-center gap-2 px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-lg transition-colors font-medium shadow-lg shadow-blue-500/20"
          >
            <Plus size={18} /> Add Customer
          </button>
        ) : null}
      </PageHeader>

        <DataTable
          columns={columns}
          data={data} 
          loading={loading}
          onEdit={canUpdate ? (item) => {
            setCurrent(item);
            setIsModalOpen(true);
          } : undefined}
          onDelete={canUpdate ? (item) => {
            setCurrent(item);
            setIsDeleteOpen(true);
          } : undefined}
          searchKeys={["name", "email", "phone", "representative_name", "representative_phone", "representative_relationship"]}
          pageSize={TABLE_PAGE_SIZE}
        />

        <Modal
          isOpen={isModalOpen}
          onClose={() => {
            setIsModalOpen(false);
          }}
          title={current.uuid ? "Edit Customer" : "Add New Customer"}
          size="xl"
        >
          <CustomerForm
            key={current.uuid ?? "new-customer"}
            initial={buildCustomerInitialValues(current)}
            submitLabel={current.uuid ? "Update Customer" : "Save Customer"}
            showPhotoFields={false}
            onCancel={() => {
              setIsModalOpen(false);
            }}
            onSubmit={async (values) => {
              const payload = {
                name: values.first_name,
                fname: values.father_name || null,
                gname: values.grandfather_name || null,
                job_title: values.job_title || null,
                tazkira_number: values.tazkira_number || null,
                phone: values.phone_primary,
                phone1: values.phone_secondary || null,
                email: values.email || null,
                status: values.status,
                address: values.address || null,
                current_area: values.current_area || null,
                current_district: values.current_district || null,
                current_province: values.current_province || null,
                original_area: values.original_area || null,
                original_district: values.original_district || null,
                original_province: values.original_province || null,
                representative_name: values.representative_name || null,
                representative_fname: values.representative_father_name || null,
                representative_gname: values.representative_grandfather_name || null,
                representative_job_title: values.representative_job_title || null,
                representative_relationship: values.representative_relationship || null,
                representative_phone: values.representative_phone || null,
                representative_tazkira_number: values.representative_tazkira_number || null,
                representative_current_area: values.representative_current_area || null,
                representative_current_district: values.representative_current_district || null,
                representative_current_province: values.representative_current_province || null,
                representative_original_area: values.representative_original_area || null,
                representative_original_district: values.representative_original_district || null,
                representative_original_province: values.representative_original_province || null,
                attachment: values.attachment_file,
              };

              if (current.uuid) {
                await customerUpdate(current.uuid, payload);
              } else {
                await customerCreate(payload);
              }

              setIsModalOpen(false);
              setCurrent({});
              await refresh();
            }}
          />

          {current.uuid ? (
            <div className="mt-6">
              <CustomerAttachmentsSection
                customerId={current.id}
                customerUuid={current.uuid}
                onDocumentsChanged={refresh}
                title="Existing Customer Attachments"
                description="Preview, download, and delete the attachments already linked to this customer."
              />
            </div>
          ) : null}
        </Modal>

        <ConfirmDialog
          isOpen={isDeleteOpen}
          onClose={() => setIsDeleteOpen(false)}
          onConfirm={handleDelete}
          title="Delete Customer"
          message={`Are you sure you want to delete customer ${current.name ?? ""}? This action cannot be undone.`}
        />
      </div>
    </RequirePermission>
  );
}
