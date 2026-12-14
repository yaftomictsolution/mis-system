<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\ProjectContract;
use App\Models\ProjectContractPayment;
use App\Models\User;
use App\Services\ProjectContractService;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Str;
use Illuminate\Validation\Rule;

class ProjectContractController extends Controller
{
    private const OFFLINE_WINDOW_MONTHS = 12;

    public function __construct(
        private readonly ProjectContractService $projectContracts,
    ) {}

    public function index(Request $request): JsonResponse
    {
        $validated = $request->validate([
            'q' => ['nullable', 'string', 'max:255'],
            'project_id' => ['nullable', 'integer', 'min:1'],
            'project_uuid' => ['nullable', 'uuid'],
            'since' => ['nullable', 'date'],
            'offline' => ['nullable', 'boolean'],
            'page' => ['nullable', 'integer', 'min:1'],
            'per_page' => ['nullable', 'integer', 'min:1', 'max:200'],
        ]);

        $offline = $request->boolean('offline');
        $since = $validated['since'] ?? null;
        $includeDeleted = $offline || ! is_null($since);

        $query = ProjectContract::query()
            ->with(['parentContract', 'project', 'township', 'apartment', 'contractor'])
            ->orderByDesc('updated_at');

        if ($includeDeleted) {
            $query->withTrashed();
        }

        if (! empty($validated['project_id'])) {
            $query->where('project_id', (int) $validated['project_id']);
        }

        if (! empty($validated['project_uuid'])) {
            $query->whereHas('project', fn ($projectQuery) => $projectQuery->where('uuid', $validated['project_uuid']));
        }

        $search = trim((string) ($validated['q'] ?? ''));
        if ($search !== '') {
            $query->where(function ($builder) use ($search): void {
                $builder
                    ->where('contract_number', 'like', "%{$search}%")
                    ->orWhere('contract_role', 'like', "%{$search}%")
                    ->orWhere('contractor_name', 'like', "%{$search}%")
                    ->orWhere('scope_type', 'like', "%{$search}%")
                    ->orWhere('scope_description', 'like', "%{$search}%")
                    ->orWhere('status', 'like', "%{$search}%")
                    ->orWhereHas('project', fn ($projectQuery) => $projectQuery->where('name', 'like', "%{$search}%"))
                    ->orWhereHas('township', fn ($townshipQuery) => $townshipQuery->where('name', 'like', "%{$search}%"))
                    ->orWhereHas('apartment', fn ($apartmentQuery) => $apartmentQuery->where('apartment_code', 'like', "%{$search}%"));
            });
        }

        if ($since) {
            $query->where(function ($builder) use ($since): void {
                $builder
                    ->where('updated_at', '>', $since)
                    ->orWhere('deleted_at', '>', $since);
            });
        }

        if ($offline) {
            $windowStart = now()->subMonths(self::OFFLINE_WINDOW_MONTHS);
            $query->where(function ($builder) use ($windowStart): void {
                $builder
                    ->where('updated_at', '>=', $windowStart)
                    ->orWhere(function ($deleted) use ($windowStart): void {
                        $deleted
                            ->whereNotNull('deleted_at')
                            ->where('deleted_at', '>=', $windowStart);
                    });
            });
        }

        $perPage = (int) ($validated['per_page'] ?? 100);
        $page = (int) ($validated['page'] ?? 1);
        $paginator = $query->paginate($perPage, ['*'], 'page', $page);

        return response()->json([
            'data' => collect($paginator->items())
                ->map(fn (ProjectContract $contract): array => $this->projectContracts->contractPayload($contract))
                ->values()
                ->all(),
            'meta' => [
                'page' => $paginator->currentPage(),
                'per_page' => $paginator->perPage(),
                'total' => $paginator->total(),
                'has_more' => $paginator->hasMorePages(),
                'server_time' => now()->toISOString(),
            ],
        ]);
    }

    public function paymentsIndex(Request $request): JsonResponse
    {
        $validated = $request->validate([
            'q' => ['nullable', 'string', 'max:255'],
            'contract_uuid' => ['nullable', 'uuid'],
            'project_id' => ['nullable', 'integer', 'min:1'],
            'since' => ['nullable', 'date'],
            'offline' => ['nullable', 'boolean'],
            'page' => ['nullable', 'integer', 'min:1'],
            'per_page' => ['nullable', 'integer', 'min:1', 'max:200'],
        ]);

        $offline = $request->boolean('offline');
        $since = $validated['since'] ?? null;
        $includeDeleted = $offline || ! is_null($since);

        $query = ProjectContractPayment::query()
            ->with(['contract.project', 'project', 'account', 'accountTransaction'])
            ->orderByDesc('payment_date')
            ->orderByDesc('id');

        if ($includeDeleted) {
            $query->withTrashed();
        }

        if (! empty($validated['contract_uuid'])) {
            $query->whereHas('contract', fn ($contractQuery) => $contractQuery->where('uuid', $validated['contract_uuid']));
        }

        if (! empty($validated['project_id'])) {
            $query->where('project_id', (int) $validated['project_id']);
        }

        $search = trim((string) ($validated['q'] ?? ''));
        if ($search !== '') {
            $query->where(function ($builder) use ($search): void {
                $builder
                    ->where('payment_number', 'like', "%{$search}%")
                    ->orWhere('contractor_name', 'like', "%{$search}%")
                    ->orWhere('status', 'like', "%{$search}%")
                    ->orWhere('notes', 'like', "%{$search}%")
                    ->orWhereHas('contract', fn ($contractQuery) => $contractQuery->where('contract_number', 'like', "%{$search}%"))
                    ->orWhereHas('account', fn ($accountQuery) => $accountQuery->where('name', 'like', "%{$search}%"));
            });
        }

        if ($since) {
            $query->where(function ($builder) use ($since): void {
                $builder
                    ->where('updated_at', '>', $since)
                    ->orWhere('deleted_at', '>', $since);
            });
        }

        if ($offline) {
            $windowStart = now()->subMonths(self::OFFLINE_WINDOW_MONTHS);
            $query->where(function ($builder) use ($windowStart): void {
                $builder
                    ->where('updated_at', '>=', $windowStart)
                    ->orWhere(function ($deleted) use ($windowStart): void {
                        $deleted
                            ->whereNotNull('deleted_at')
                            ->where('deleted_at', '>=', $windowStart);
                    });
            });
        }

        $perPage = (int) ($validated['per_page'] ?? 100);
        $page = (int) ($validated['page'] ?? 1);
        $paginator = $query->paginate($perPage, ['*'], 'page', $page);

        return response()->json([
            'data' => collect($paginator->items())
                ->map(fn (ProjectContractPayment $payment): array => $this->projectContracts->paymentPayload($payment))
                ->values()
                ->all(),
            'meta' => [
                'page' => $paginator->currentPage(),
                'per_page' => $paginator->perPage(),
                'total' => $paginator->total(),
                'has_more' => $paginator->hasMorePages(),
                'server_time' => now()->toISOString(),
            ],
        ]);
    }

    public function store(Request $request): JsonResponse
    {
        if (! $this->canManageContracts($request->user(), 'project_contracts.create')) {
            return response()->json(['message' => 'Only Admin or contract managers can manage project contracts.'], 403);
        }

        $data = $this->validateContract($request);
        $uuid = trim((string) ($data['uuid'] ?? '')) ?: (string) Str::uuid();
        $contract = $this->projectContracts->upsertContract($uuid, $data);

        return response()->json(['data' => $this->projectContracts->contractPayload($contract)], 201);
    }

    public function update(Request $request, string $uuid): JsonResponse
    {
        if (! $this->canManageContracts($request->user(), 'project_contracts.update')) {
            return response()->json(['message' => 'Only Admin or contract managers can manage project contracts.'], 403);
        }

        $data = $this->validateContract($request, $uuid);
        $contract = $this->projectContracts->upsertContract($uuid, $data);

        return response()->json(['data' => $this->projectContracts->contractPayload($contract)]);
    }

    public function destroy(Request $request, string $uuid): JsonResponse
    {
        if (! $this->canManageContracts($request->user(), 'project_contracts.delete')) {
            return response()->json(['message' => 'Only Admin or contract managers can manage project contracts.'], 403);
        }

        $this->projectContracts->deleteContract($uuid);

        return response()->json(['message' => 'Deleted']);
    }

    public function storePayment(Request $request, string $uuid): JsonResponse
    {
        if (! $this->canPostContractPayments($request->user())) {
            return response()->json(['message' => 'Only Admin or payment approvers can post contractor payments.'], 403);
        }

        $validated = $request->validate([
            'uuid' => ['nullable', 'uuid'],
            'payment_number' => ['nullable', 'string', 'max:80'],
            'amount' => ['required', 'numeric', 'min:0.01'],
            'currency_code' => ['nullable', Rule::in(['USD', 'AFN'])],
            'payment_date' => ['nullable', 'date'],
            'payment_method' => ['nullable', 'string', 'max:100'],
            'account_id' => ['nullable', 'integer', 'min:1', Rule::exists('accounts', 'id')],
            'account_uuid' => ['nullable', 'uuid'],
            'notes' => ['nullable', 'string'],
        ]);

        $validated['contract_uuid'] = $uuid;
        $paymentUuid = trim((string) ($validated['uuid'] ?? '')) ?: (string) Str::uuid();
        $payment = $this->projectContracts->postPayment(
            $paymentUuid,
            $validated,
            (int) ($request->user()?->id ?? 0) ?: null
        );

        return response()->json(['data' => $this->projectContracts->paymentPayload($payment)], 201);
    }

    public function voidPayment(Request $request, string $uuid): JsonResponse
    {
        if (! $this->canPostContractPayments($request->user())) {
            return response()->json(['message' => 'Only Admin or payment approvers can void contractor payments.'], 403);
        }

        $payment = $this->projectContracts->voidPayment($uuid, (int) ($request->user()?->id ?? 0) ?: null);

        return response()->json(['data' => $this->projectContracts->paymentPayload($payment)]);
    }

    private function canManageContracts(?User $user, string $permission): bool
    {
        if (! $user) {
            return false;
        }

        return $user->hasRole('Admin') || $user->can('contracts.manage') || $user->can($permission);
    }

    private function canPostContractPayments(?User $user): bool
    {
        if (! $user) {
            return false;
        }

        return $user->hasRole('Admin') || $user->can('payments.approve') || $user->can('project_contracts.pay');
    }

    private function validateContract(Request $request, ?string $uuid = null): array
    {
        $validationUuid = $uuid ?: trim((string) $request->input('uuid', ''));

        return $request->validate([
            'uuid' => ['nullable', 'uuid'],
            'contract_number' => [
                'nullable',
                'string',
                'max:80',
                Rule::unique('project_contracts', 'contract_number')->ignore(
                    $validationUuid !== ''
                        ? ProjectContract::withTrashed()->where('uuid', $validationUuid)->value('id')
                        : null
                ),
            ],
            'contract_role' => ['required', Rule::in(['main_contractor', 'subcontractor'])],
            'parent_contract_id' => ['nullable', 'integer', 'min:1', Rule::exists('project_contracts', 'id')],
            'parent_contract_uuid' => ['nullable', 'uuid'],
            'project_id' => ['nullable', 'integer', 'min:1', Rule::exists('projects', 'id')],
            'project_uuid' => ['nullable', 'uuid'],
            'township_id' => ['nullable', 'integer', 'min:1', Rule::exists('townships', 'id')],
            'township_uuid' => ['nullable', 'uuid'],
            'apartment_id' => ['nullable', 'integer', 'min:1', Rule::exists('apartments', 'id')],
            'apartment_uuid' => ['nullable', 'uuid'],
            'contractor_id' => ['nullable', 'integer', 'min:1', Rule::exists('vendors', 'id')],
            'contractor_uuid' => ['nullable', 'uuid'],
            'contractor_name' => ['nullable', 'string', 'max:255'],
            'scope_type' => ['required', Rule::in(['project', 'township', 'apartment', 'service'])],
            'scope_description' => ['required', 'string', 'max:5000'],
            'contract_amount' => ['required', 'numeric', 'min:0.01'],
            'currency_code' => ['nullable', Rule::in(['USD', 'AFN'])],
            'retention_percent' => ['nullable', 'numeric', 'min:0', 'max:100'],
            'advance_amount' => ['nullable', 'numeric', 'min:0'],
            'progress_percent' => ['nullable', 'numeric', 'min:0', 'max:100'],
            'status' => ['nullable', Rule::in(['draft', 'active', 'paused', 'completed', 'terminated'])],
            'start_date' => ['nullable', 'date'],
            'end_date' => ['nullable', 'date', 'after_or_equal:start_date'],
            'notes' => ['nullable', 'string'],
            'attachments' => ['nullable', 'array'],
        ]);
    }
}
