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

        $this->notifyAdmins([
            'category' => 'material_request_approval_required',
            'title' => 'Material Request Approval Required: ' . $this->requestNo($request->request_no, $request->uuid),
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
        ]);
    }

    public function notifyForPurchaseRequest(PurchaseRequest $request): void
    {
        $request->loadMissing(['project:id,name', 'warehouse:id,name', 'vendor:id,name', 'requestedByEmployee:id,first_name,last_name,email']);

        $this->notifyApprovers(
            'purchase_requests.approve',
            [
                'category' => 'purchase_request_approval_required',
                'title' => 'Purchase Request Approval Required: ' . $this->requestNo($request->request_no, $request->uuid),
                'message' => 'A purchase request was submitted and is waiting for admin approval.',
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

    public function notifyForAssetRequest(AssetRequest $request): void
    {
        $request->loadMissing(['project:id,name', 'requestedByEmployee:id,first_name,last_name,email', 'requestedAsset:id,asset_code,asset_name']);

        $this->notifyApprovers(
            'asset_requests.approve',
            [
                'category' => 'asset_request_approval_required',
                'title' => 'Asset Request Approval Required: ' . $this->requestNo($request->request_no, $request->uuid),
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

    private function notifyApprovers(string $specificPermission, array $payload): void
    {
        $approvers = User::query()
            ->where('status', 'active')
            ->get()
            ->filter(fn (User $user): bool => $user->hasRole('Admin') || $user->can('inventory.approve') || $user->can($specificPermission))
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
        $admins = User::query()
            ->where('status', 'active')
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
        return rtrim((string) config('app.frontend_url', config('app.url')), '/') . $path;
    }
}
