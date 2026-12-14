<?php

namespace App\Services;

use App\Models\Account;
use App\Models\AccountTransaction;
use App\Models\Apartment;
use App\Models\Project;
use App\Models\ProjectContract;
use App\Models\ProjectContractPayment;
use App\Models\Township;
use App\Models\Vendor;
use Carbon\CarbonImmutable;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Str;
use Illuminate\Validation\ValidationException;

class ProjectContractService
{
    public function __construct(
        private readonly AccountLedgerService $accountLedger,
        private readonly ExchangeRateService $exchangeRateService,
    ) {}

    public function upsertContract(string $uuid, array $payload): ProjectContract
    {
        return DB::transaction(function () use ($uuid, $payload): ProjectContract {
            $contract = ProjectContract::withTrashed()->where('uuid', $uuid)->first();

            if (! $contract) {
                $contract = new ProjectContract;
                $contract->uuid = $uuid;
            } elseif ($contract->trashed()) {
                $contract->restore();
            }

            $project = $this->resolveProject($payload);
            $township = $this->resolveTownship($payload);
            $apartment = $this->resolveApartment($payload);
            $contractor = $this->resolveVendor($payload);
            $parent = $this->resolveParentContract($payload);
            $contractorName = trim((string) ($payload['contractor_name'] ?? $contractor?->name ?? $contract->contractor_name ?? ''));

            if (! $project) {
                throw ValidationException::withMessages(['project_id' => 'Project is required.']);
            }

            if ($contractorName === '') {
                throw ValidationException::withMessages(['contractor_id' => 'Contractor is required.']);
            }

            if ($township && (int) $township->project_id !== (int) $project->id) {
                throw ValidationException::withMessages(['township_id' => 'Selected township does not belong to this project.']);
            }

            if ($apartment) {
                if ($apartment->project_id && (int) $apartment->project_id !== (int) $project->id) {
                    throw ValidationException::withMessages(['apartment_id' => 'Selected apartment does not belong to this project.']);
                }
                if ($township && $apartment->township_id && (int) $apartment->township_id !== (int) $township->id) {
                    throw ValidationException::withMessages(['apartment_id' => 'Selected apartment does not belong to this township.']);
                }
            }

            $contractRole = $this->normalizeContractRole($payload['contract_role'] ?? $contract->contract_role);
            $scopeType = $this->normalizeScopeType($payload['scope_type'] ?? $contract->scope_type);
            $this->validateScopeTarget($scopeType, $township, $apartment);
            $this->validateParentContract($contract, $contractRole, $parent, $project);

            $contract->contract_number = $this->uniqueContractNumber(
                trim((string) ($payload['contract_number'] ?? $contract->contract_number ?? '')),
                $contract->id
            );
            $contract->contract_role = $contractRole;
            $contract->parent_contract_id = $parent?->id;
            $contract->project_id = $project->id;
            $contract->township_id = $township?->id;
            $contract->apartment_id = $apartment?->id;
            $contract->contractor_id = $contractor?->id;
            $contract->contractor_name = $contractorName;
            $contract->scope_type = $scopeType;
            $contract->scope_description = trim((string) ($payload['scope_description'] ?? $contract->scope_description ?? ''));
            if ($contract->scope_description === '') {
                throw ValidationException::withMessages(['scope_description' => 'Scope description is required.']);
            }
            $contract->contract_amount = $this->money($payload['contract_amount'] ?? $contract->contract_amount);
            if ((float) $contract->contract_amount <= 0) {
                throw ValidationException::withMessages(['contract_amount' => 'Contract amount must be greater than zero.']);
            }
            $paidAmount = $contract->exists ? $this->contractPaidAmount($contract) : 0.0;
            if ((float) $contract->contract_amount < $paidAmount) {
                throw ValidationException::withMessages([
                    'contract_amount' => 'Contract amount cannot be lower than the amount already paid.',
                ]);
            }
            $contract->currency_code = $this->normalizeCurrency((string) ($payload['currency_code'] ?? $contract->currency_code ?? 'USD'));
            $contract->retention_percent = $this->percent($payload['retention_percent'] ?? $contract->retention_percent);
            $contract->advance_amount = $this->money($payload['advance_amount'] ?? $contract->advance_amount);
            $contract->progress_percent = $this->percent($payload['progress_percent'] ?? $contract->progress_percent);
            $contract->status = $this->normalizeContractStatus($payload['status'] ?? $contract->status);
            $contract->start_date = array_key_exists('start_date', $payload)
                ? $this->dateOrNull($payload['start_date'])
                : $contract->start_date;
            $contract->end_date = array_key_exists('end_date', $payload)
                ? $this->dateOrNull($payload['end_date'])
                : $contract->end_date;
            $contract->notes = array_key_exists('notes', $payload)
                ? $this->stringOrNull($payload['notes'])
                : $contract->notes;
            if (array_key_exists('attachments', $payload)) {
                $contract->attachments = $this->normalizeAttachments($payload['attachments']);
            }

            $this->assertNoDuplicateOpenContract($contract);
            $contract->save();
            $this->recalculateContract($contract);

            return $contract->fresh([
                'parentContract',
                'project',
                'township',
                'apartment',
                'contractor',
                'payments.account',
                'payments.accountTransaction',
            ]);
        });
    }

    public function deleteContract(string $uuid): void
    {
        DB::transaction(function () use ($uuid): void {
            $contract = ProjectContract::withTrashed()->where('uuid', $uuid)->first();
            if (! $contract || $contract->trashed()) {
                return;
            }

            if ($contract->payments()->where('status', '!=', 'void')->exists()) {
                throw ValidationException::withMessages([
                    'contract' => 'This contract already has payment history. Mark it terminated instead.',
                ]);
            }

            $contract->delete();
        });
    }

    public function postPayment(string $paymentUuid, array $payload, ?int $actorId = null): ProjectContractPayment
    {
        return DB::transaction(function () use ($paymentUuid, $payload, $actorId): ProjectContractPayment {
            $existing = ProjectContractPayment::withTrashed()->where('uuid', $paymentUuid)->first();
            if ($existing && ! $existing->trashed()) {
                if (($payload['status'] ?? null) === 'void') {
                    return $this->voidPayment($paymentUuid, $actorId);
                }

                return $existing->fresh(['contract', 'project', 'account', 'accountTransaction']);
            }

            $contract = $this->resolveContractForPayment($payload);
            if (Schema::hasTable('accounting_operations')) {
                throw ValidationException::withMessages(['payment' => 'Use Accounting Requests & Approvals for contractor advances, progress bills and payments. Supporting evidence and a different reviewer are required.']);
            }
            if (! $contract) {
                throw ValidationException::withMessages(['contract_uuid' => 'Project contract is required.']);
            }

            if ($contract->status !== 'active') {
                throw ValidationException::withMessages([
                    'contract_uuid' => 'Only active project contracts can receive payments.',
                ]);
            }

            $amount = $this->money($payload['amount'] ?? 0);
            if ($amount <= 0) {
                throw ValidationException::withMessages(['amount' => 'Payment amount must be greater than zero.']);
            }

            $this->recalculateContract($contract);
            $contract->refresh();
            if ($amount > round((float) $contract->payable_amount, 2)) {
                throw ValidationException::withMessages(['amount' => 'Payment amount cannot exceed remaining payable.']);
            }

            $account = $this->resolveAccount($payload);
            if (! $account) {
                throw ValidationException::withMessages(['account_id' => 'Payment account is required.']);
            }
            if (strtolower(trim((string) $account->status)) !== 'active') {
                throw ValidationException::withMessages(['account_id' => 'Selected payment account is inactive.']);
            }

            $currency = $this->normalizeCurrency((string) ($payload['currency_code'] ?? $contract->currency_code ?? 'USD'));
            $payment = new ProjectContractPayment;
            $payment->uuid = $paymentUuid;
            $payment->payment_number = $this->uniquePaymentNumber(trim((string) ($payload['payment_number'] ?? '')), null);
            $payment->project_contract_id = $contract->id;
            $payment->project_id = $contract->project_id;
            $payment->account_id = $account->id;
            $payment->contractor_name = $contract->contractor_name;
            $payment->amount = $amount;
            $payment->currency_code = $currency;
            $payment->payment_date = $this->dateTimeOrNow($payload['payment_date'] ?? null);
            $payment->payment_method = $this->stringOrNull($payload['payment_method'] ?? 'contractor_payment', 100);
            $payment->notes = $this->stringOrNull($payload['notes'] ?? null);
            $payment->status = 'posted';
            $payment->save();

            $posting = $this->accountLedger->postModuleTransaction(
                accountId: $account->id,
                sourceAmount: $amount,
                sourceCurrency: $currency,
                direction: 'out',
                module: 'project_contracts',
                referenceType: 'contractor_contract_payment',
                referenceUuid: $payment->uuid,
                description: sprintf('Contractor payment %s for %s', $payment->payment_number, $contract->contract_number),
                paymentMethod: $payment->payment_method,
                transactionDate: $payment->payment_date,
                actorId: $actorId,
                metadata: [
                    'project_contract_id' => $contract->id,
                    'project_contract_uuid' => $contract->uuid,
                    'project_contract_payment_id' => $payment->id,
                    'project_contract_payment_uuid' => $payment->uuid,
                    'project_id' => $contract->project_id,
                    'project_uuid' => $contract->project?->uuid,
                    'contractor_id' => $contract->contractor_id,
                    'contractor_name' => $contract->contractor_name,
                ],
                errorKey: 'account_id'
            );

            $payment->account_transaction_id = $posting['transaction']->id;
            $payment->saveQuietly();

            $this->recalculateContract($contract);

            return $payment->fresh(['contract', 'project', 'account', 'accountTransaction']);
        });
    }

    public function voidPayment(string $paymentUuid, ?int $actorId = null): ProjectContractPayment
    {
        return DB::transaction(function () use ($paymentUuid, $actorId): ProjectContractPayment {
            $payment = ProjectContractPayment::query()
                ->with(['contract'])
                ->lockForUpdate()
                ->where('uuid', $paymentUuid)
                ->firstOrFail();

            if ($payment->status === 'void') {
                return $payment->fresh(['contract', 'project', 'account', 'accountTransaction']);
            }

            $this->reversePaymentPosting($payment, $actorId);
            $payment->status = 'void';
            $payment->saveQuietly();

            if ($payment->contract) {
                $this->recalculateContract($payment->contract);
            }

            return $payment->fresh(['contract', 'project', 'account', 'accountTransaction']);
        });
    }

    public function contractPayload(ProjectContract $contract): array
    {
        $contract->loadMissing(['parentContract', 'project', 'township', 'apartment', 'contractor']);

        return [
            'id' => $contract->id,
            'uuid' => $contract->uuid,
            'contract_number' => $contract->contract_number,
            'contract_role' => $contract->contract_role,
            'parent_contract_id' => $contract->parent_contract_id,
            'parent_contract_uuid' => $contract->parentContract?->uuid,
            'parent_contract_number' => $contract->parentContract?->contract_number,
            'project_id' => $contract->project_id,
            'project_uuid' => $contract->project?->uuid,
            'project_name' => $contract->project?->name,
            'township_id' => $contract->township_id,
            'township_uuid' => $contract->township?->uuid,
            'township_name' => $contract->township?->name,
            'apartment_id' => $contract->apartment_id,
            'apartment_uuid' => $contract->apartment?->uuid,
            'apartment_code' => $contract->apartment?->apartment_code,
            'contractor_id' => $contract->contractor_id,
            'contractor_uuid' => $contract->contractor?->uuid,
            'contractor_name' => $contract->contractor_name ?: $contract->contractor?->name,
            'scope_type' => $contract->scope_type,
            'scope_description' => $contract->scope_description,
            'contract_amount' => (float) $contract->contract_amount,
            'currency_code' => $contract->currency_code,
            'retention_percent' => (float) $contract->retention_percent,
            'advance_amount' => (float) $contract->advance_amount,
            'paid_amount' => (float) $contract->paid_amount,
            'payable_amount' => (float) $contract->payable_amount,
            'progress_percent' => (float) $contract->progress_percent,
            'status' => $contract->status,
            'start_date' => optional($contract->start_date)->toISOString(),
            'end_date' => optional($contract->end_date)->toISOString(),
            'notes' => $contract->notes,
            'attachments' => $contract->attachments ?: [],
            'created_at' => optional($contract->created_at)->toISOString(),
            'updated_at' => optional($contract->updated_at)->toISOString(),
            'deleted_at' => optional($contract->deleted_at)->toISOString(),
        ];
    }

    public function paymentPayload(ProjectContractPayment $payment): array
    {
        $payment->loadMissing(['contract.project', 'project', 'account', 'accountTransaction']);
        $contract = $payment->contract;

        return [
            'id' => $payment->id,
            'uuid' => $payment->uuid,
            'payment_number' => $payment->payment_number,
            'contract_id' => $payment->project_contract_id,
            'contract_uuid' => $contract?->uuid,
            'contract_number' => $contract?->contract_number,
            'project_id' => $payment->project_id,
            'project_uuid' => $payment->project?->uuid ?: $contract?->project?->uuid,
            'project_name' => $payment->project?->name ?: $contract?->project?->name,
            'contractor_name' => $payment->contractor_name ?: $contract?->contractor_name,
            'amount' => (float) $payment->amount,
            'currency_code' => $payment->currency_code,
            'payment_date' => optional($payment->payment_date)->toISOString(),
            'payment_method' => $payment->payment_method,
            'account_id' => $payment->account_id,
            'account_uuid' => $payment->account?->uuid,
            'account_name' => $payment->account?->name,
            'account_currency' => $payment->account?->currency,
            'account_transaction_id' => $payment->account_transaction_id,
            'account_transaction_uuid' => $payment->accountTransaction?->uuid,
            'notes' => $payment->notes,
            'status' => $payment->status,
            'created_at' => optional($payment->created_at)->toISOString(),
            'updated_at' => optional($payment->updated_at)->toISOString(),
            'deleted_at' => optional($payment->deleted_at)->toISOString(),
        ];
    }

    private function recalculateContract(ProjectContract $contract): void
    {
        $paid = $this->contractPaidAmount($contract);

        $contract->paid_amount = round((float) $paid, 2);
        $contract->payable_amount = max(0, round((float) $contract->contract_amount - (float) $contract->paid_amount, 2));
        $contract->saveQuietly();
    }

    private function contractPaidAmount(ProjectContract $contract): float
    {
        if (! $contract->exists) {
            return 0.0;
        }

        return round((float) ProjectContractPayment::query()
            ->where('project_contract_id', $contract->id)
            ->where('status', '!=', 'void')
            ->sum('amount'), 2);
    }

    private function validateScopeTarget(string $scopeType, ?Township $township, ?Apartment $apartment): void
    {
        if ($scopeType === 'township' && ! $township) {
            throw ValidationException::withMessages(['township_id' => 'Township is required for township-scope contracts.']);
        }

        if ($scopeType === 'apartment' && ! $apartment) {
            throw ValidationException::withMessages(['apartment_id' => 'Apartment is required for apartment-scope contracts.']);
        }
    }

    private function validateParentContract(
        ProjectContract $contract,
        string $contractRole,
        ?ProjectContract $parent,
        Project $project
    ): void {
        if ($contractRole !== 'subcontractor') {
            return;
        }

        if (! $parent) {
            throw ValidationException::withMessages([
                'parent_contract_uuid' => 'A subcontractor contract must be linked to a parent main contractor contract.',
            ]);
        }

        if ($contract->exists && (int) $parent->id === (int) $contract->id) {
            throw ValidationException::withMessages([
                'parent_contract_uuid' => 'A contract cannot be its own parent contract.',
            ]);
        }

        if ((int) $parent->project_id !== (int) $project->id) {
            throw ValidationException::withMessages([
                'parent_contract_uuid' => 'Parent contract must belong to the same project.',
            ]);
        }

        if ($parent->contract_role !== 'main_contractor') {
            throw ValidationException::withMessages([
                'parent_contract_uuid' => 'Parent contract must be a main contractor contract.',
            ]);
        }

        if (in_array($parent->status, ['terminated'], true)) {
            throw ValidationException::withMessages([
                'parent_contract_uuid' => 'Parent contract cannot be terminated.',
            ]);
        }
    }

    private function assertNoDuplicateOpenContract(ProjectContract $contract): void
    {
        if (! in_array($contract->status, ['draft', 'active', 'paused'], true)) {
            return;
        }

        $query = ProjectContract::query()
            ->where('project_id', $contract->project_id)
            ->where('scope_type', $contract->scope_type)
            ->whereIn('status', ['draft', 'active', 'paused'])
            ->when($contract->exists, fn ($builder) => $builder->where('id', '!=', $contract->id));

        if ($contract->contractor_id) {
            $query->where('contractor_id', $contract->contractor_id);
        } else {
            $query->whereNull('contractor_id')
                ->where('contractor_name', $contract->contractor_name);
        }

        if ($contract->scope_type === 'township') {
            $query->where('township_id', $contract->township_id);
        } elseif ($contract->scope_type === 'apartment') {
            $query->where('apartment_id', $contract->apartment_id);
        } else {
            $query->whereNull('township_id')->whereNull('apartment_id');
        }

        if ($query->exists()) {
            throw ValidationException::withMessages([
                'contractor_id' => 'An open contract already exists for this contractor, project, and scope.',
            ]);
        }
    }

    private function reversePaymentPosting(ProjectContractPayment $payment, ?int $actorId): void
    {
        if (! $payment->account_transaction_id) {
            return;
        }

        $original = AccountTransaction::query()->lockForUpdate()->find($payment->account_transaction_id);
        if (! $original || $original->status === 'reversed') {
            return;
        }

        $account = Account::query()->lockForUpdate()->findOrFail($original->account_id);
        $amount = round((float) $original->amount, 2);
        $reverseDirection = $original->direction === 'out' ? 'in' : 'out';

        AccountTransaction::query()->create([
            'uuid' => (string) Str::uuid(),
            'account_id' => $original->account_id,
            'direction' => $reverseDirection,
            'amount' => $amount,
            'currency_code' => $original->currency_code,
            'exchange_rate_snapshot' => $original->exchange_rate_snapshot,
            'amount_usd' => $original->amount_usd,
            'module' => $original->module,
            'reference_type' => 'contractor_contract_payment_reversal',
            'reference_uuid' => $payment->uuid,
            'description' => sprintf('Reversal for contractor payment %s', $payment->payment_number),
            'payment_method' => $original->payment_method,
            'transaction_date' => now(),
            'created_by_user_id' => $actorId,
            'status' => 'posted',
            'reversal_of_id' => $original->id,
            'metadata' => [
                'project_contract_payment_id' => $payment->id,
                'project_contract_payment_uuid' => $payment->uuid,
                'reversed_transaction_uuid' => $original->uuid,
            ],
        ]);

        $original->status = 'reversed';
        $original->saveQuietly();

        $account->current_balance = $reverseDirection === 'in'
            ? round((float) $account->current_balance + $amount, 2)
            : round((float) $account->current_balance - $amount, 2);
        $account->saveQuietly();
    }

    private function resolveProject(array $payload): ?Project
    {
        $id = (int) ($payload['project_id'] ?? 0);
        if ($id > 0) {
            $project = Project::withTrashed()->find($id);
            if ($project) {
                return $project;
            }
        }

        $uuid = trim((string) ($payload['project_uuid'] ?? ''));

        return $uuid !== '' ? Project::withTrashed()->where('uuid', $uuid)->first() : null;
    }

    private function resolveTownship(array $payload): ?Township
    {
        $id = (int) ($payload['township_id'] ?? 0);
        if ($id > 0) {
            $township = Township::withTrashed()->find($id);
            if ($township) {
                return $township;
            }
        }

        $uuid = trim((string) ($payload['township_uuid'] ?? ''));

        return $uuid !== '' ? Township::withTrashed()->where('uuid', $uuid)->first() : null;
    }

    private function resolveApartment(array $payload): ?Apartment
    {
        $id = (int) ($payload['apartment_id'] ?? 0);
        if ($id > 0) {
            $apartment = Apartment::withTrashed()->find($id);
            if ($apartment) {
                return $apartment;
            }
        }

        $uuid = trim((string) ($payload['apartment_uuid'] ?? ''));

        return $uuid !== '' ? Apartment::withTrashed()->where('uuid', $uuid)->first() : null;
    }

    private function resolveVendor(array $payload): ?Vendor
    {
        $id = (int) ($payload['contractor_id'] ?? 0);
        if ($id > 0) {
            $vendor = Vendor::withTrashed()->find($id);
            if ($vendor) {
                return $vendor;
            }
        }

        $uuid = trim((string) ($payload['contractor_uuid'] ?? ''));

        return $uuid !== '' ? Vendor::withTrashed()->where('uuid', $uuid)->first() : null;
    }

    private function resolveParentContract(array $payload): ?ProjectContract
    {
        $id = (int) ($payload['parent_contract_id'] ?? 0);
        if ($id > 0) {
            $parent = ProjectContract::withTrashed()->find($id);
            if ($parent) {
                return $parent;
            }
        }

        $uuid = trim((string) ($payload['parent_contract_uuid'] ?? ''));

        return $uuid !== '' ? ProjectContract::withTrashed()->where('uuid', $uuid)->first() : null;
    }

    private function resolveContractForPayment(array $payload): ?ProjectContract
    {
        $id = (int) ($payload['contract_id'] ?? $payload['project_contract_id'] ?? 0);
        if ($id > 0) {
            $contract = ProjectContract::withTrashed()->with(['project', 'contractor'])->find($id);
            if ($contract) {
                return $contract;
            }
        }

        $uuid = trim((string) ($payload['contract_uuid'] ?? ''));

        return $uuid !== '' ? ProjectContract::withTrashed()->with(['project', 'contractor'])->where('uuid', $uuid)->first() : null;
    }

    private function resolveAccount(array $payload): ?Account
    {
        $id = (int) ($payload['account_id'] ?? 0);
        if ($id > 0) {
            $account = Account::query()->find($id);
            if ($account) {
                return $account;
            }
        }

        $uuid = trim((string) ($payload['account_uuid'] ?? ''));

        return $uuid !== '' ? Account::query()->where('uuid', $uuid)->first() : null;
    }

    private function uniqueContractNumber(string $candidate, ?int $ignoreId): string
    {
        $number = $candidate !== '' ? strtoupper($candidate) : $this->makeSequence('CNT');

        while (ProjectContract::withTrashed()
            ->where('contract_number', $number)
            ->when($ignoreId, fn ($query) => $query->where('id', '!=', $ignoreId))
            ->exists()) {
            $number = $this->makeSequence('CNT');
        }

        return $number;
    }

    private function uniquePaymentNumber(string $candidate, ?int $ignoreId): string
    {
        $number = $candidate !== '' ? strtoupper($candidate) : $this->makeSequence('CPAY');

        while (ProjectContractPayment::withTrashed()
            ->where('payment_number', $number)
            ->when($ignoreId, fn ($query) => $query->where('id', '!=', $ignoreId))
            ->exists()) {
            $number = $this->makeSequence('CPAY');
        }

        return $number;
    }

    private function makeSequence(string $prefix): string
    {
        return sprintf('%s-%s-%04d', $prefix, now()->format('Ymd'), random_int(1000, 9999));
    }

    private function normalizeCurrency(string $value): string
    {
        return $this->exchangeRateService->normalizeCurrency($value ?: 'USD');
    }

    private function normalizeContractRole(mixed $value): string
    {
        return strtolower(trim((string) $value)) === 'subcontractor' ? 'subcontractor' : 'main_contractor';
    }

    private function normalizeScopeType(mixed $value): string
    {
        $scope = strtolower(trim((string) $value));

        return in_array($scope, ['township', 'apartment', 'service'], true) ? $scope : 'project';
    }

    private function normalizeContractStatus(mixed $value): string
    {
        $status = strtolower(trim((string) $value));

        return in_array($status, ['active', 'paused', 'completed', 'terminated'], true) ? $status : 'draft';
    }

    private function money(mixed $value): float
    {
        $amount = (float) $value;

        return round(max(0, $amount), 2);
    }

    private function percent(mixed $value): float
    {
        $percent = (float) $value;

        return round(min(100, max(0, $percent)), 2);
    }

    private function dateOrNull(mixed $value): ?string
    {
        if ($value === null || trim((string) $value) === '') {
            return null;
        }

        return CarbonImmutable::parse((string) $value)->toDateString();
    }

    private function dateTimeOrNow(mixed $value): string
    {
        if ($value === null || trim((string) $value) === '') {
            return now()->toDateTimeString();
        }

        return CarbonImmutable::parse((string) $value)->toDateTimeString();
    }

    private function stringOrNull(mixed $value, int $max = 5000): ?string
    {
        $trimmed = trim((string) ($value ?? ''));

        return $trimmed !== '' ? mb_substr($trimmed, 0, $max) : null;
    }

    private function normalizeAttachments(mixed $value): array
    {
        if (! is_array($value)) {
            return [];
        }

        return collect($value)
            ->filter(fn ($item): bool => is_array($item))
            ->map(fn (array $item): array => [
                'id' => trim((string) ($item['id'] ?? (string) Str::uuid())),
                'file_name' => mb_substr(trim((string) ($item['file_name'] ?? $item['name'] ?? 'attachment')), 0, 255),
                'file_type' => mb_substr(trim((string) ($item['file_type'] ?? $item['type'] ?? 'application/octet-stream')), 0, 120),
                'file_size' => (int) ($item['file_size'] ?? $item['size'] ?? 0),
                'created_at' => $item['created_at'] ?? now()->toISOString(),
            ])
            ->values()
            ->all();
    }
}
