<?php

namespace App\Services;

use App\Models\AssetRequest;
use App\Models\MaterialRequest;
use App\Models\PurchaseRequest;
use App\Models\User;
use App\Notifications\InventoryRequestApprovalRequiredNotification;

class InventoryRequestApprovalAlertService
{
    public function notifyForMaterialRequest(MaterialRequest $request): void
    {
        $request->loadMissing(['project:id,name', 'warehouse:id,name', 'requestedByEmployee:id,first_name,last_name,email']);

        $this->notifyApprovers(
            'material_requests.approve',
            [
                'category' => 'material_request_approval_required',
                'title' => 'Material Request Approval Required: '.$this->requestNo($request->request_no, $request->uuid),
                'message' => 'A material request was submitted and is waiting for admin approval.',
                'request_type' => 'material_request',
                'request_uuid' => (string) $request->uuid,
                'request_no' => $this->requestNo($request->request_no, $request->uuid),
                'project_id' => $request->project_id ? (int) $request->project_id : null,
                'project_name' => $request->project?->name,
                'warehouse_id' => $request->warehouse_id ? (int) $request->warehouse_id : null,
                'warehouse_name' => $request->warehouse?->name,
                'requested_by_employee_id' => $request->requested_by_employee_id ? (int) $request->requested_by_employee_id : null,
                'requested_by_employee_name' => $this->employeeName($request->requestedByEmployee),
                'status' => (string) ($request->status ?? 'pending'),
                'action_url' => $this->frontendUrl('/inventory-requests?queue=waiting-approval'),
                'requested_at' => optional($request->requested_at)->toISOString(),
                'created_at' => now()->toISOString(),
            ]
        );
    }

    public function notifyStorekeepersForMaterialIssue(MaterialRequest $request): void
    {
        $request->loadMissing(['project:id,name', 'warehouse:id,name', 'requestedByEmployee:id,first_name,last_name,email', 'approvedByUser:id,name']);

        $this->notifyStorekeepers([
            'category' => 'material_request_issue_required',
            'title' => 'Material Request Approved - Issue Required: '.$this->requestNo($request->request_no, $request->uuid),
            'message' => 'A material request has been approved and is ready for warehouse issue.',
            'request_type' => 'material_request',
            'request_uuid' => (string) $request->uuid,
            'request_no' => $this->requestNo($request->request_no, $request->uuid),
            'project_id' => $request->project_id ? (int) $request->project_id : null,
            'project_name' => $request->project?->name,
            'warehouse_id' => $request->warehouse_id ? (int) $request->warehouse_id : null,
            'warehouse_name' => $request->warehouse?->name,
            'requested_by_employee_id' => $request->requested_by_employee_id ? (int) $request->requested_by_employee_id : null,
            'requested_by_employee_name' => $this->employeeName($request->requestedByEmployee),
            'approved_by_user_id' => $request->approved_by_user_id ? (int) $request->approved_by_user_id : null,
            'approved_by_user_name' => $request->approvedByUser?->name,
            'approved_at' => optional($request->approved_at)->toISOString(),
            'status' => (string) ($request->status ?? 'approved'),
            'action_url' => $this->frontendUrl('/inventory-requests?queue=issue-ready'),
            'requested_at' => optional($request->requested_at)->toISOString(),
            'created_at' => now()->toISOString(),
        ]);
    }

    public function notifyForPurchaseRequest(PurchaseRequest $request, bool $checked = false): void
    {
        $request->loadMissing(['project:id,name', 'warehouse:id,name', 'vendor:id,name', 'requestedByEmployee:id,first_name,last_name,email']);

        $this->notifyApprovers(
            $request->procurement_review_required && ! $checked ? 'purchase_requests.review' : 'purchase_requests.approve',
            [
                'category' => 'purchase_request_approval_required',
                'title' => 'Purchase Request Approval Required: '.$this->requestNo($request->request_no, $request->uuid),
                'message' => $request->procurement_review_required && ! $checked ? 'Check the requested items, supplier and estimates before submitting this request for approval.' : 'A purchase request was checked and is waiting for admin approval.',
                'request_type' => 'purchase_request',
                'request_uuid' => (string) $request->uuid,
                'request_no' => $this->requestNo($request->request_no, $request->uuid),
                'purchase_type' => (string) ($request->request_type ?? 'material'),
                'project_id' => $request->project_id ? (int) $request->project_id : null,
                'project_name' => $request->project?->name,
                'warehouse_id' => $request->warehouse_id ? (int) $request->warehouse_id : null,
                'warehouse_name' => $request->warehouse?->name,
                'vendor_id' => $request->vendor_id ? (int) $request->vendor_id : null,
                'vendor_name' => $request->vendor?->name,
                'requested_by_employee_id' => $request->requested_by_employee_id ? (int) $request->requested_by_employee_id : null,
                'requested_by_employee_name' => $this->employeeName($request->requestedByEmployee),
                'status' => (string) ($request->status ?? 'pending'),
                'action_url' => $this->frontendUrl('/purchase-requests?queue=waiting-approval'),
                'requested_at' => optional($request->requested_at)->toISOString(),
                'created_at' => now()->toISOString(),
            ]
        );
    }

    public function notifyFinanceForPurchasePayment(PurchaseRequest $request): void
    {
        $request->loadMissing(['project:id,name', 'warehouse:id,name', 'vendor:id,name', 'requestedByEmployee:id,first_name,last_name,email', 'approvedByUser:id,name']);

        $this->notifyFinanceUsers([
            'category' => 'purchase_request_payment_required',
            'title' => 'Purchase Request Approved - Payment Required: '.$this->requestNo($request->request_no, $request->uuid),
            'message' => $request->procurement_review_required ? 'Create a purchase order, receive the goods and approve a matched supplier invoice before payment.' : 'A purchase request has been approved and is ready for finance payment.',
            'request_type' => 'purchase_request',
            'request_uuid' => (string) $request->uuid,
            'request_no' => $this->requestNo($request->request_no, $request->uuid),
            'purchase_type' => (string) ($request->request_type ?? 'material'),
            'project_id' => $request->project_id ? (int) $request->project_id : null,
            'project_name' => $request->project?->name,
            'warehouse_id' => $request->warehouse_id ? (int) $request->warehouse_id : null,
            'warehouse_name' => $request->warehouse?->name,
            'vendor_id' => $request->vendor_id ? (int) $request->vendor_id : null,
            'vendor_name' => $request->vendor?->name,
            'requested_by_employee_id' => $request->requested_by_employee_id ? (int) $request->requested_by_employee_id : null,
            'requested_by_employee_name' => $this->employeeName($request->requestedByEmployee),
            'approved_by_user_id' => $request->approved_by_user_id ? (int) $request->approved_by_user_id : null,
            'approved_by_user_name' => $request->approvedByUser?->name,
            'approved_at' => optional($request->approved_at)->toISOString(),
            'status' => (string) ($request->status ?? 'approved'),
            'action_url' => $this->frontendUrl($request->procurement_review_required ? '/purchase-requests?queue=waiting-approval' : '/purchase-requests?queue=finance-payment'),
            'requested_at' => optional($request->requested_at)->toISOString(),
            'created_at' => now()->toISOString(),
        ]);
    }

    public function notifyStorekeepersForPurchaseReceive(PurchaseRequest $request): void
    {
        $request->loadMissing([
            'project:id,name',
            'warehouse:id,name',
            'vendor:id,name',
            'requestedByEmployee:id,first_name,last_name,email',
            'approvedByUser:id,name',
            'paymentProcessedByUser:id,name',
        ]);

        $this->notifyPurchaseReceivers([
            'category' => 'purchase_request_receive_required',
            'title' => 'Purchase Request Paid - Receive Stock: '.$this->requestNo($request->request_no, $request->uuid),
            'message' => 'A purchase request payment has been posted and is ready for warehouse receiving.',
            'request_type' => 'purchase_request',
            'request_uuid' => (string) $request->uuid,
            'request_no' => $this->requestNo($request->request_no, $request->uuid),
            'purchase_type' => (string) ($request->request_type ?? 'material'),
            'project_id' => $request->project_id ? (int) $request->project_id : null,
            'project_name' => $request->project?->name,
            'warehouse_id' => $request->warehouse_id ? (int) $request->warehouse_id : null,
            'warehouse_name' => $request->warehouse?->name,
            'vendor_id' => $request->vendor_id ? (int) $request->vendor_id : null,
            'vendor_name' => $request->vendor?->name,
            'requested_by_employee_id' => $request->requested_by_employee_id ? (int) $request->requested_by_employee_id : null,
            'requested_by_employee_name' => $this->employeeName($request->requestedByEmployee),
            'approved_by_user_id' => $request->approved_by_user_id ? (int) $request->approved_by_user_id : null,
            'approved_by_user_name' => $request->approvedByUser?->name,
            'approved_at' => optional($request->approved_at)->toISOString(),
            'payment_processed_by_user_id' => $request->payment_processed_by_user_id ? (int) $request->payment_processed_by_user_id : null,
            'payment_processed_by_user_name' => $request->paymentProcessedByUser?->name,
            'payment_processed_at' => optional($request->payment_processed_at)->toISOString(),
            'status' => (string) ($request->status ?? 'paid'),
            'action_url' => $this->frontendUrl('/purchase-requests?queue=receive-ready'),
            'requested_at' => optional($request->requested_at)->toISOString(),
            'created_at' => now()->toISOString(),
        ]);
    }

    public function notifyForAssetRequest(AssetRequest $request): void
    {
        $request->loadMissing(['project:id,name', 'requestedByEmployee:id,first_name,last_name,email', 'requestedAsset:id,asset_code,asset_name']);

        $this->notifyApprovers(
            'asset_requests.approve',
            [
                'category' => 'asset_request_approval_required',
                'title' => 'Asset Request Approval Required: '.$this->requestNo($request->request_no, $request->uuid),
                'message' => 'An asset request was submitted and is waiting for admin approval.',
                'request_type' => 'asset_request',
                'request_uuid' => (string) $request->uuid,
                'request_no' => $this->requestNo($request->request_no, $request->uuid),
                'project_id' => $request->project_id ? (int) $request->project_id : null,
                'project_name' => $request->project?->name,
                'requested_asset_id' => $request->requested_asset_id ? (int) $request->requested_asset_id : null,
                'requested_asset_name' => $request->requestedAsset?->asset_name,
                'requested_asset_code' => $request->requestedAsset?->asset_code,
                'asset_type' => $request->asset_type,
                'quantity_requested' => round((float) ($request->quantity_requested ?? 0), 2),
                'requested_by_employee_id' => $request->requested_by_employee_id ? (int) $request->requested_by_employee_id : null,
                'requested_by_employee_name' => $this->employeeName($request->requestedByEmployee),
                'status' => (string) ($request->status ?? 'pending'),
                'action_url' => $this->frontendUrl('/asset-requests?queue=waiting-approval'),
                'requested_at' => optional($request->requested_at)->toISOString(),
                'created_at' => now()->toISOString(),
            ]
        );
    }

    public function notifyStorekeepersForAssetAllocation(AssetRequest $request): void
    {
        $request->loadMissing(['project:id,name', 'requestedByEmployee:id,first_name,last_name,email', 'requestedAsset:id,asset_code,asset_name', 'approvedByUser:id,name']);

        $this->notifyStorekeepers([
            'category' => 'asset_request_allocation_required',
            'title' => 'Asset Request Approved - Allocation Required: '.$this->requestNo($request->request_no, $request->uuid),
            'message' => 'An asset request has been approved and is ready for allocation.',
            'request_type' => 'asset_request',
            'request_uuid' => (string) $request->uuid,
            'request_no' => $this->requestNo($request->request_no, $request->uuid),
            'project_id' => $request->project_id ? (int) $request->project_id : null,
            'project_name' => $request->project?->name,
            'requested_asset_id' => $request->requested_asset_id ? (int) $request->requested_asset_id : null,
            'requested_asset_name' => $request->requestedAsset?->asset_name,
            'requested_asset_code' => $request->requestedAsset?->asset_code,
            'asset_type' => $request->asset_type,
            'quantity_requested' => round((float) ($request->quantity_requested ?? 0), 2),
            'requested_by_employee_id' => $request->requested_by_employee_id ? (int) $request->requested_by_employee_id : null,
            'requested_by_employee_name' => $this->employeeName($request->requestedByEmployee),
            'approved_by_user_id' => $request->approved_by_user_id ? (int) $request->approved_by_user_id : null,
            'approved_by_user_name' => $request->approvedByUser?->name,
            'approved_at' => optional($request->approved_at)->toISOString(),
            'status' => (string) ($request->status ?? 'approved'),
            'action_url' => $this->frontendUrl('/asset-requests?queue=allocate-ready'),
            'requested_at' => optional($request->requested_at)->toISOString(),
            'created_at' => now()->toISOString(),
        ]);
    }

    private function notifyApprovers(string $specificPermission, array $payload): void
    {
        $approvers = $this->activeUsers()
            ->get()
            ->filter(fn (User $user): bool => $user->hasRole('Admin') || ($specificPermission !== 'purchase_requests.review' && $user->can('inventory.approve')) || $user->can($specificPermission))
            ->values();

        if ($approvers->isEmpty()) {
            return;
        }

        $notification = new InventoryRequestApprovalRequiredNotification($payload);
        foreach ($approvers as $approver) {
            try {
                $approver->notify($notification);
            } catch (\Throwable $exception) {
                report($exception);
            }
        }
    }

    private function notifyAdmins(array $payload): void
    {
        $admins = $this->activeUsers()
            ->get()
            ->filter(fn (User $user): bool => $user->hasRole('Admin'))
            ->values();

        if ($admins->isEmpty()) {
            return;
        }

        $notification = new InventoryRequestApprovalRequiredNotification($payload);
        foreach ($admins as $admin) {
            try {
                $admin->notify($notification);
            } catch (\Throwable $exception) {
                report($exception);
            }
        }
    }

    private function notifyFinanceUsers(array $payload): void
    {
        $financeUsers = $this->activeUsers()
            ->get()
            ->filter(fn (User $user): bool => $user->hasAnyRole(['Admin', 'Accountant', 'Finance', 'FinanceManager', 'Finance Manager'])
                || $user->can('purchase_requests.finance'))
            ->values();

        if ($financeUsers->isEmpty()) {
            return;
        }

        $notification = new InventoryRequestApprovalRequiredNotification($payload);
        foreach ($financeUsers as $financeUser) {
            try {
                $financeUser->notify($notification);
            } catch (\Throwable $exception) {
                report($exception);
            }
        }
    }

    private function notifyStorekeepers(array $payload): void
    {
        $storekeepers = $this->activeUsers()
            ->get()
            ->filter(fn (User $user): bool => $user->hasAnyRole(['Storekeeper', 'Warehouse Manager', 'WarehouseManager'])
                || $user->can('inventory.issue')
                || $user->can('asset_requests.issue')
                || $user->can('material_requests.issue')
                || $user->can('purchase_requests.receive'))
            ->values();

        if ($storekeepers->isEmpty()) {
            return;
        }

        $notification = new InventoryRequestApprovalRequiredNotification($payload);
        foreach ($storekeepers as $storekeeper) {
            try {
                $storekeeper->notify($notification);
            } catch (\Throwable $exception) {
                report($exception);
            }
        }
    }

    private function notifyPurchaseReceivers(array $payload): void
    {
        $receivers = $this->activeUsers()
            ->get()
            ->filter(fn (User $user): bool => $user->hasAnyRole(['Storekeeper', 'Warehouse Manager', 'WarehouseManager', 'Accountant'])
                || $user->can('inventory.issue')
                || $user->can('purchase_requests.receive'))
            ->values();

        if ($receivers->isEmpty()) {
            return;
        }

        $notification = new InventoryRequestApprovalRequiredNotification($payload);
        foreach ($receivers as $receiver) {
            try {
                $receiver->notify($notification);
            } catch (\Throwable $exception) {
                report($exception);
            }
        }
    }

    private function requestNo(?string $requestNo, ?string $uuid): string
    {
        $value = trim((string) $requestNo);

        return $value !== '' ? $value : strtoupper(substr((string) $uuid, 0, 8));
    }

    private function employeeName(mixed $employee): ?string
    {
        if (! $employee) {
            return null;
        }

        $name = trim(implode(' ', array_filter([
            $employee->first_name ?? null,
            $employee->last_name ?? null,
        ])));

        return $name !== '' ? $name : ($employee->email ?? null);
    }

    private function frontendUrl(string $path): string
    {
        return rtrim((string) config('app.frontend_url', config('app.url')), '/').$path;
    }

    private function activeUsers()
    {
        return User::query()
            ->where(function ($query): void {
                $query
                    ->whereNull('status')
                    ->orWhereRaw('LOWER(status) = ?', ['active']);
            });
    }
}
