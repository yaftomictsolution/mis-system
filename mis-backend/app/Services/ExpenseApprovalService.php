<?php

namespace App\Services;

use App\Models\Expense;
use App\Models\User;
use App\Notifications\InventoryRequestApprovalRequiredNotification;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Storage;

class ExpenseApprovalService
{
    private const REVIEW_FIELDS = ['amount', 'currency_code', 'account_id', 'expense_date', 'money_recipient',
        'expense_description', 'expense_category_id', 'expense_category_name', 'evidence_uuids'];

    public function __construct(private AccountingService $ledger, private AccountLedgerService $cash) {}

    public function prepareSubmission(Expense $expense, int $actor): void
    {
        $evidence = array_values(array_unique($expense->evidence_uuids ?? ($expense->evidence_uuid ? [$expense->evidence_uuid] : [])));
        $previous = $expense->getOriginal('evidence_uuids') ?? ($expense->getOriginal('evidence_uuid') ? [$expense->getOriginal('evidence_uuid')] : []);
        foreach (array_diff($evidence, $previous) as $uuid) {
            app(AccountingEvidenceService::class)->assertOwned($uuid, $actor);
        }
        $expense->evidence_uuids = $evidence;
        if ($expense->account_transaction_id) {
            return;
        }
        if (! $expense->exists || $expense->isDirty(self::REVIEW_FIELDS)) {
            $expense->forceFill(['approval_status' => 'pending', 'payment_status' => 'pending', 'submitted_by_user_id' => $actor,
                'approved_by' => null, 'rejected_by_user_id' => null, 'rejection_reason' => null, 'reviewed_at' => null]);
        }
    }

    public function submitted(Expense $expense): void
    {
        if ($expense->account_transaction_id || (! $expense->wasRecentlyCreated && ! $expense->wasChanged([...self::REVIEW_FIELDS, 'submitted_by_user_id']))) {
            return;
        }
        $this->retireLegacyRequests($expense);
        $uuid = $expense->uuid;
        DB::afterCommit(function () use ($uuid): void {
            $expense = Expense::query()->where('uuid', $uuid)->first();
            if (! $expense || $expense->approval_status !== 'pending') {
                return;
            }
            $this->notifyReviewers($expense);
        });
    }

    private function notifyReviewers(Expense $expense): void
    {
        foreach (User::query()->where('status', 'active')->get() as $user) {
            if (($user->hasRole('Admin') || $user->can('accounting.post')) && (int) $user->id !== (int) ($expense->submitted_by_user_id ?? $expense->created_by_user_id)) {
                try {
                    $user->notify(new InventoryRequestApprovalRequiredNotification([
                        'title' => 'Expense awaiting approval', 'message' => $expense->expense_number.' - '.$expense->amount.' '.$expense->currency_code.' - '.$expense->money_recipient,
                        'category' => 'accounting', 'expense_uuid' => $expense->uuid,
                        'action_url' => '/accounting?tab=operations&expense='.$expense->uuid,
                        'url' => '/accounting?tab=operations&expense='.$expense->uuid,
                    ]));
                } catch (\Throwable $error) {
                    report($error);
                }
            }
        }
    }

    public function token(Expense $expense): string
    {
        return hash('sha256', json_encode([$expense->uuid, $expense->amount, $expense->currency_code, $expense->account_id,
            $expense->expense_date?->toDateString(), $expense->money_recipient, $expense->expense_description,
            $expense->expense_category_id, $expense->category?->ledger_account_code, $expense->evidence_uuids, $expense->evidence_uuid,
            $expense->submitted_by_user_id ?? $expense->created_by_user_id, $expense->approval_status]));
    }

    public function requests(): Collection
    {
        $ledgerNames = DB::table('ledger_accounts')->where('type', 'expense')->pluck('name', 'code');

        return Expense::query()->with(['account', 'category', 'requester'])->orderByDesc('id')->get()->map(function (Expense $expense) use ($ledgerNames): array {
            $code = $expense->category?->ledger_account_code ?: '5900';

            return ['id' => $expense->id, 'uuid' => $expense->uuid, 'source_module' => 'expenses', 'kind' => 'expense_payment',
                'entry_date' => $expense->expense_date?->toDateString(), 'reference' => $expense->expense_number,
                'description' => $expense->expense_description, 'created_by' => $expense->submitted_by_user_id ?? $expense->created_by_user_id,
                'requester_name' => $expense->requester?->full_name ?: $expense->requester?->name,
                'approved_by' => $expense->approved_by, 'reviewed_at' => $expense->reviewed_at?->toISOString(),
                'rejection_reason' => $expense->rejection_reason, 'review_token' => $this->token($expense),
                'status' => $expense->account_transaction_id ? 'posted' : ($expense->approval_status === 'rejected' ? 'rejected' : 'draft'),
                'evidence_uuid' => $expense->evidence_uuid, 'evidence_uuids' => $expense->evidence_uuids ?? [],
                'payload' => ['expense_id' => $expense->id, 'expense_details' => ['amount' => $expense->amount, 'currency' => $expense->currency_code,
                    'account' => $expense->account?->name, 'recipient' => $expense->money_recipient, 'date' => $expense->expense_date?->toDateString()],
                    'expense_ledger' => $ledgerNames->get($code, $code)]];
        });
    }

    public function assertCategoryLedger(?string $code): void
    {
        if (! $code) {
            return;
        }
        $account = DB::table('ledger_accounts')->where('code', $code)->where('type', 'expense')->where('is_active', true)->first();
        if (! $account || DB::table('ledger_accounts')->where('parent_id', $account->id)->exists()) {
            $this->ledger->fail('Choose an active detail expense ledger account for this category.');
        }
    }

    public function review(string $uuid, int $actor, string $token, bool $reject = false, ?string $reason = null): Expense
    {
        return DB::transaction(function () use ($uuid, $actor, $token, $reject, $reason): Expense {
            DB::table('ledger_accounts')->orderBy('id')->lockForUpdate()->first();
            $expense = Expense::query()->with('category')->where('uuid', $uuid)->lockForUpdate()->firstOrFail();
            if ((int) ($expense->submitted_by_user_id ?? $expense->created_by_user_id) === $actor) {
                $this->ledger->fail('A different authorized user must review this expense.');
            }
            if ($expense->account_transaction_id) {
                return $expense;
            }
            if (! hash_equals($this->token($expense), $token)) {
                $this->ledger->fail('This expense changed. Refresh and review the latest amount, account and attachments.');
            }
            if ($expense->approval_status === 'rejected') {
                $this->ledger->fail('This expense was rejected. The requester must edit and resubmit it before approval.');
            }
            if ($reject) {
                $expense->forceFill(['approval_status' => 'rejected', 'payment_status' => 'rejected', 'rejected_by_user_id' => $actor,
                    'reviewed_at' => now(), 'rejection_reason' => $reason])->saveQuietly();
            } else {
                $evidence = $expense->evidence_uuids ?: ($expense->evidence_uuid ? [$expense->evidence_uuid] : []);
                if (! $evidence) {
                    $this->ledger->fail('The requester must attach a supporting document before this expense can be processed.');
                }
                foreach ($evidence as $fileUuid) {
                    $file = DB::table('accounting_evidence')->where('uuid', $fileUuid)->first();
                    if (! $file || ! Storage::disk('local')->exists($file->file_path)) {
                        $this->ledger->fail('An expense supporting document is missing. Ask the requester to upload it again.');
                    }
                }
                if (! $expense->expense_date || $expense->expense_date->isFuture()) {
                    $this->ledger->fail('An expense payment cannot be posted with a future date.');
                }
                $ledger = DB::table('ledger_accounts')->where('code', $expense->category?->ledger_account_code ?: '5900')->where('type', 'expense')->where('is_active', true)->first();
                if (! $ledger || DB::table('ledger_accounts')->where('parent_id', $ledger->id)->exists()) {
                    $this->ledger->fail('Configure an active detail expense ledger account on this expense category before approval.');
                }
                $expense->forceFill(['approval_status' => 'approved', 'approved_by' => $actor, 'reviewed_at' => now(),
                    'ledger_account_id' => $ledger->id, 'evidence_uuid' => $evidence[0]])->saveQuietly();
                $this->cash->syncExpensePosting($expense, $actor);
                $expense->refresh()->forceFill(['payment_status' => 'paid'])->saveQuietly();
            }
            $this->retireLegacyRequests($expense);
            $requesterId = $expense->submitted_by_user_id ?? $expense->created_by_user_id;
            $reference = $expense->expense_number;
            DB::afterCommit(function () use ($requesterId, $uuid, $reference, $reject): void {
                $requester = User::query()->find($requesterId);
                if (! $requester) {
                    return;
                }
                try {
                    $requester->notify(new InventoryRequestApprovalRequiredNotification([
                        'title' => $reject ? 'Expense rejected' : 'Expense approved and processed',
                        'message' => $reference, 'category' => 'accounting', 'expense_uuid' => $uuid,
                        'action_url' => '/expenses', 'url' => '/expenses',
                    ]));
                } catch (\Throwable $error) {
                    report($error);
                }
            });

            return $expense->fresh();
        }, 3);
    }

    public function retireLegacyRequests(Expense $expense): void
    {
        foreach (DB::table('accounting_operations')->where('kind', 'expense_payment')->whereIn('status', ['draft', 'approved'])->get() as $request) {
            if ((int) (json_decode($request->payload, true)['expense_id'] ?? 0) === (int) $expense->id) {
                DB::table('accounting_operations')->where('id', $request->id)->update(['status' => 'rejected', 'updated_at' => now()]);
            }
        }
    }
}
