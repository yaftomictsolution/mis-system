<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Http\Requests\ReviewExpenseRequest;
use App\Models\Account;
use App\Models\Expense;
use App\Models\ExpenseCategory;
use App\Services\AccountLedgerService;
use App\Services\ExpenseApprovalService;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Illuminate\Validation\Rule;

class ExpenseController extends Controller
{
    public function __construct(
        private readonly AccountLedgerService $accountLedgerService,
        private readonly ExpenseApprovalService $approvals,
    ) {}

    public function index(Request $request): JsonResponse
    {
        $validated = $request->validate([
            'q' => ['nullable', 'string', 'max:255'],
            'since' => ['nullable', 'date'],
            'offline' => ['nullable', 'boolean'],
            'page' => ['nullable', 'integer', 'min:1'],
            'per_page' => ['nullable', 'integer', 'min:1', 'max:200'],
        ]);

        $since = $validated['since'] ?? null;
        $query = Expense::query()
            ->with(['account', 'accountTransaction'])
            ->orderByDesc('expense_date')
            ->orderByDesc('id');
        if ($request->boolean('offline') || $since) {
            $query->withTrashed();
        }
        if ($since) {
            $query->where(fn ($builder) => $builder
                ->where('updated_at', '>', $since)
                ->orWhere('deleted_at', '>', $since));
        }

        $search = trim((string) ($validated['q'] ?? ''));
        if ($search !== '') {
            $query->where(fn ($builder) => $builder
                ->where('expense_number', 'like', "%{$search}%")
                ->orWhere('expense_category_name', 'like', "%{$search}%")
                ->orWhere('expense_description', 'like', "%{$search}%")
                ->orWhere('money_recipient', 'like', "%{$search}%")
                ->orWhere('payment_status', 'like', "%{$search}%"));
        }

        $paginator = $query->paginate(
            (int) ($validated['per_page'] ?? 100),
            ['*'],
            'page',
            (int) ($validated['page'] ?? 1),
        );

        return response()->json([
            'data' => collect($paginator->items())->map(fn (Expense $expense): array => $this->payload($expense))->values(),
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
        $incomingUuid = trim((string) $request->input('uuid', ''));
        $existing = $incomingUuid !== '' ? Expense::withTrashed()->where('uuid', $incomingUuid)->first() : null;
        $data = $this->validatePayload($request, $existing);
        $created = false;

        $expense = DB::transaction(function () use ($data, $incomingUuid, $existing, $request, &$created): Expense {
            DB::table('ledger_accounts')->orderBy('id')->lockForUpdate()->first();
            $expense = $existing
                ? Expense::withTrashed()->where('id', $existing->id)->lockForUpdate()->firstOrFail()
                : null;
            if (! $expense) {
                $expense = new Expense;
                $expense->uuid = $incomingUuid !== '' ? $incomingUuid : (string) Str::uuid();
                $expense->created_by_user_id = $request->user()?->id;
                $created = true;
            } elseif ($expense->trashed()) {
                $expense->restore();
            }
            $this->fillExpense($expense, $data);
            $this->approvals->prepareSubmission($expense, $request->user()->id);
            $expense->save();
            $this->approvals->submitted($expense);

            return $expense;
        });

        $expense->refresh();

        return response()->json(['data' => $this->payload($expense)], $created ? 201 : 200);
    }

    public function update(Request $request, string $uuid): JsonResponse
    {
        $expense = Expense::withTrashed()->where('uuid', $uuid)->firstOrFail();
        $data = $this->validatePayload($request, $expense);
        DB::transaction(function () use ($expense, $data, $request): void {
            DB::table('ledger_accounts')->orderBy('id')->lockForUpdate()->first();
            $expense = Expense::withTrashed()->whereKey($expense->id)->lockForUpdate()->firstOrFail();
            if ($expense->trashed()) {
                $expense->restore();
            }
            $this->fillExpense($expense, $data);
            $this->approvals->prepareSubmission($expense, $request->user()->id);
            $expense->save();
            $this->approvals->submitted($expense);
        });
        $expense->refresh();

        return response()->json(['data' => $this->payload($expense)]);
    }

    public function destroy(Request $request, string $uuid): JsonResponse
    {
        $expense = Expense::withTrashed()->where('uuid', $uuid)->first();
        if ($expense && ! $expense->trashed()) {
            DB::transaction(function () use ($expense, $request): void {
                $this->accountLedgerService->reverseLinkedExpensePosting(
                    $expense,
                    $request->user()?->id,
                    'Expense entry deleted'
                );
                $expense->delete();
                $this->approvals->retireLegacyRequests($expense);
            });
        }

        return response()->json(['message' => 'Deleted']);
    }

    public function approve(ReviewExpenseRequest $request, string $uuid): JsonResponse
    {
        $expense = $this->approvals->review($uuid, $request->user()->id, $request->validated('review_token'));

        return response()->json(['data' => $this->payload($expense)]);
    }

    public function reject(ReviewExpenseRequest $request, string $uuid): JsonResponse
    {
        $expense = $this->approvals->review($uuid, $request->user()->id, $request->validated('review_token'), true, $request->validated('reason'));

        return response()->json(['data' => $this->payload($expense)]);
    }

    private function validatePayload(Request $request, ?Expense $expense = null): array
    {
        $this->resolveAccountRelation($request);

        return $request->validate([
            'uuid' => ['nullable', 'uuid'],
            'expense_number' => ['nullable', 'string', 'max:120', Rule::unique('expenses', 'expense_number')->ignore($expense?->id)],
            'expense_date' => ['required', 'date'],
            'amount' => ['required', 'numeric', 'gt:0', 'max:9999999999999999.99'],
            'currency_code' => ['required', Rule::in(['USD', 'AFN'])],
            'expense_category_uuid' => ['nullable', 'uuid'],
            'expense_category_name' => ['nullable', 'string', 'max:160'],
            'expense_description' => ['nullable', 'string', 'max:5000'],
            'money_recipient' => ['required', 'string', 'max:255'],
            'payment_status' => ['nullable', 'string', 'max:50'],
            'account_id' => [
                'required',
                'integer',
                'min:1',
                Rule::exists('accounts', 'id')->where(fn ($query) => $query->whereNull('deleted_at')->where('status', 'active')),
            ],
            'account_uuid' => ['nullable', 'uuid'],
            'evidence_uuids' => ['sometimes', 'array', 'max:20'],
            'evidence_uuids.*' => ['required', 'uuid', 'distinct'],
        ]);
    }

    private function fillExpense(Expense $expense, array $data): void
    {
        $categoryUuid = trim((string) ($data['expense_category_uuid'] ?? ''));
        $category = $categoryUuid !== '' ? ExpenseCategory::query()->where('uuid', $categoryUuid)->first() : null;
        $expense->expense_number = trim((string) ($data['expense_number'] ?? '')) ?: $this->nextNumber();
        $expense->expense_date = $data['expense_date'];
        $expense->amount = round((float) $data['amount'], 2);
        $expense->currency_code = strtoupper((string) $data['currency_code']);
        $expense->expense_category_id = $category?->id;
        $expense->expense_category_uuid = $category?->uuid ?? ($categoryUuid ?: null);
        $expense->expense_category_name = $category?->name
            ?? (filled($data['expense_category_name'] ?? null) ? trim((string) $data['expense_category_name']) : null);
        $expense->expense_description = filled($data['expense_description'] ?? null)
            ? trim((string) $data['expense_description'])
            : null;
        $expense->money_recipient = trim((string) $data['money_recipient']);
        if (! $expense->account_transaction_id) {
            $expense->payment_status = 'pending';
        }
        if (array_key_exists('evidence_uuids', $data)) {
            $expense->evidence_uuids = $data['evidence_uuids'];
        }
        $expense->account_id = (int) $data['account_id'];
    }

    private function resolveAccountRelation(Request $request): void
    {
        $accountId = (int) $request->input('account_id', 0);
        $accountUuid = trim((string) $request->input('account_uuid', ''));
        if ($accountUuid === '' || ($accountId > 0 && Account::query()->whereKey($accountId)->exists())) {
            return;
        }

        $resolvedId = Account::query()->where('uuid', $accountUuid)->value('id');
        if ($resolvedId) {
            $request->merge(['account_id' => (int) $resolvedId]);
        }
    }

    private function nextNumber(): string
    {
        do {
            $number = 'EXP-'.now()->format('Ymd').'-'.random_int(1000, 9999);
        } while (Expense::withTrashed()->where('expense_number', $number)->exists());

        return $number;
    }

    private function payload(Expense $expense): array
    {
        return [
            'id' => $expense->id,
            'uuid' => $expense->uuid,
            'expense_number' => $expense->expense_number,
            'expense_date' => optional($expense->expense_date)->toDateString(),
            'amount' => (float) $expense->amount,
            'currency_code' => $expense->currency_code,
            'expense_category_uuid' => $expense->expense_category_uuid,
            'expense_category_name' => $expense->expense_category_name,
            'expense_description' => $expense->expense_description,
            'money_recipient' => $expense->money_recipient,
            'payment_status' => $expense->payment_status,
            'approval_status' => $expense->approval_status,
            'evidence_uuids' => $expense->evidence_uuids ?: ($expense->evidence_uuid ? [$expense->evidence_uuid] : []),
            'evidence_files' => DB::table('accounting_evidence')->whereIn('uuid', $expense->evidence_uuids ?: ($expense->evidence_uuid ? [$expense->evidence_uuid] : []))->get(['uuid', 'file_name', 'mime_type', 'size']),
            'rejection_reason' => $expense->rejection_reason,
            'reviewed_at' => $expense->reviewed_at?->toISOString(),
            'account_id' => $expense->account_id,
            'account_uuid' => $expense->account?->uuid,
            'account_name' => $expense->account?->name,
            'account_currency' => $expense->account?->currency,
            'account_transaction_uuid' => $expense->accountTransaction?->uuid,
            'payment_currency_code' => $expense->payment_currency_code,
            'exchange_rate_snapshot' => $expense->exchange_rate_snapshot !== null ? (float) $expense->exchange_rate_snapshot : null,
            'account_amount' => $expense->account_amount !== null ? (float) $expense->account_amount : null,
            'created_by_user_id' => $expense->created_by_user_id,
            'created_at' => optional($expense->created_at)->toISOString(),
            'updated_at' => optional($expense->updated_at)->toISOString(),
            'deleted_at' => optional($expense->deleted_at)->toISOString(),
        ];
    }
}
