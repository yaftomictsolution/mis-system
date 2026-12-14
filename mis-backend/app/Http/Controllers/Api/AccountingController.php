<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Http\Requests\ReopenAccountingPeriodRequest;
use App\Http\Requests\SplitAccountingPeriodRequest;
use App\Models\Account;
use App\Models\PurchaseRequest;
use App\Services\AccountingEvidenceService;
use App\Services\AccountingPeriodService;
use App\Services\AccountingReportingService;
use App\Services\AccountingService;
use App\Services\ExpenseApprovalService;
use App\Services\ProcurementAccountingService;
use App\Support\AccountingMoney as Money;
use Database\Seeders\AccountingSetupSeeder;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\Rule;

class AccountingController extends Controller
{
    public function __construct(private AccountingService $ledger, private ProcurementAccountingService $procurement) {}

    public function initialize(Request $request)
    {
        $request->validate(['confirmation' => ['required', 'in:INITIALIZE ACCOUNTING']]);
        DB::transaction(function () use ($request) {
            (new AccountingSetupSeeder)->run();
            DB::table('ledger_accounts')->orderBy('id')->lockForUpdate()->first();
            foreach (Account::lockForUpdate()->get() as $account) {
                $this->ledger->opening($account, now()->toDateString(), $request->user()->id);
            }
        });

        return response()->json(['message' => 'Current payment balances initialized. Historical transactions were not imported.']);
    }

    public function workspace(Request $request)
    {
        $data = $request->validate(['from' => ['nullable', 'date_format:Y-m-d'], 'to' => ['nullable', 'date_format:Y-m-d', 'after_or_equal:from'], 'project_id' => ['nullable', 'integer', 'exists:projects,id']]);
        $from = $data['from'] ?? now()->startOfMonth()->toDateString();
        $to = $data['to'] ?? now()->toDateString();
        if ($from > $to) {
            $this->ledger->fail('From date must not be after To date.');
        }
        $canView = $request->user()->hasRole('Admin') || $request->user()->can('accounting.view');
        $orders = DB::table('purchase_orders')->get()->map(function ($row) {
            $row->items = json_decode($row->items, true);

            return $row;
        });
        $result = ['generated_at' => now()->toISOString(), 'orders' => $orders, 'invoices' => DB::table('supplier_invoices')->get(), 'payments' => DB::table('supplier_invoice_payments')->get(), 'purchase_requests' => DB::table('purchase_requests')->whereNull('deleted_at')->select('id', 'uuid', 'request_no', 'status', 'vendor_id', 'project_id', 'payment_account_transaction_id')->get(), 'vendors' => DB::table('vendors')->whereNull('deleted_at')->select('id', 'name')->get(), 'projects' => DB::table('projects')->whereNull('deleted_at')->select('id', 'uuid', 'name')->get(), 'townships' => DB::table('townships')->whereNull('deleted_at')->select('id', 'project_id', 'name')->get()];
        if (! $canView && ! $request->user()->can('supplier_invoices.pay')) {
            $result['payments'] = [];
        }
        if (! $canView && $request->user()->can('supplier_invoices.pay')) {
            $result['accounts'] = Account::where('status', 'active')->get(['id', 'uuid', 'name', 'currency', 'bank_name', 'current_balance']);
        }
        if ($canView) {
            $report = $this->ledger->report($from, $to, isset($data['project_id']) ? (int) $data['project_id'] : null);
            $trial = collect($report['trial_balance']);
            $value = fn ($code) => $trial->firstWhere('code', $code)['balance'] ?? '0.00';
            $cash = $bank = 0;
            foreach ($trial as $row) {
                if (! $row['payment_account_id']) {
                    continue;
                }
                if ((int) $row['parent_id'] === $this->ledger->accountId('1110')) {
                    $bank += Money::cents($row['balance']);
                } else {
                    $cash += Money::cents($row['balance']);
                }
            }
            $report['summary'] += ['cash' => Money::decimal($cash), 'bank' => Money::decimal($bank), 'receivables' => $value('1200'), 'payables' => $value('2100'), 'municipality_payable' => $value('2300'), 'customer_advances' => $value('2200'), 'unclassified' => $value('1950')];
            $reporting = app(AccountingReportingService::class);
            $project = isset($data['project_id']) ? (int) $data['project_id'] : null;
            $report['summary'] += $reporting->ceo($from, $to, $project);
            $report['cash_flows'] = $reporting->cashFlows($from, $to, $project);
            $report['aging'] = $reporting->aging($to, $project);
            // Customer obligations are a memo figure, not a company liability.
            $report['summary']['customer_municipality_due'] = Money::decimal(Money::cents(
                DB::table('apartment_sale_financials as f')->join('apartment_sales as s', 's.id', '=', 'f.apartment_sale_id')
                    ->join('apartments as a', 'a.id', '=', 's.apartment_id')
                    ->whereNull('s.deleted_at')->whereNotIn('s.status', ['cancelled', 'terminated', 'defaulted', 'closed'])
                    ->when(isset($data['project_id']), fn ($query) => $query->where('a.project_id', $data['project_id']))
                    ->sum('f.remaining_municipality')
            ));
            $entries = DB::table('journal_entries')->orderByDesc('id')->get();
            $lines = DB::table('journal_lines')->get()->groupBy('journal_entry_id');
            foreach ($entries as $entry) {
                $entry->lines = $lines->get($entry->id, collect());
            }
            $budgets = DB::table('project_budgets')->get();
            $actual = DB::table('journal_lines as l')->join('journal_entries as j', 'j.id', '=', 'l.journal_entry_id')->join('ledger_accounts as a', 'a.id', '=', 'l.ledger_account_id')->where('j.status', 'posted')->whereNotNull('l.project_id')->where('j.entry_date', '<=', $to)->where(function ($q) {
                $q->where('a.code', '1500')->whereIn('j.source_type', ['project_cost', 'contractor_bill', 'material_consumption', 'material_return', 'opening_project_cost'])
                    ->orWhere(function ($q) {
                        $q->where('a.type', 'expense')->where('a.code', '!=', '5100')->where('j.source_type', '!=', 'fiscal_close');
                    });
            })->select('l.*')->get()->groupBy(fn ($row) => $this->scope((array) $row));
            $costs = $actual->map(function ($rows, $key) use ($budgets) {
                $first = $rows->first();
                $sum = 0;
                foreach ($rows as $row) {
                    $sum += Money::cents($row->debit) - Money::cents($row->credit);
                }
                $budget = $budgets->firstWhere('scope_key', $key);

                return ['project_id' => $first->project_id, 'township_id' => $first->township_id, 'phase' => $first->phase, 'building' => $first->building, 'cost_category' => $first->cost_category ?: 'other', 'budget_usd' => $budget->amount_usd ?? '0.00', 'actual_usd' => Money::decimal($sum), 'variance_usd' => Money::decimal(Money::cents($budget->amount_usd ?? 0) - $sum)];
            })->values();
            foreach ($budgets as $budget) {
                if (! $actual->has($budget->scope_key)) {
                    $costs->push(['project_id' => $budget->project_id, 'township_id' => $budget->township_id, 'phase' => $budget->phase, 'building' => $budget->building, 'cost_category' => $budget->cost_category, 'budget_usd' => $budget->amount_usd, 'actual_usd' => '0.00', 'variance_usd' => $budget->amount_usd]);
                }
            }
            $result += ['report' => $report, 'ledger_accounts' => DB::table('ledger_accounts')->orderBy('code')->get(), 'entries' => $entries, 'periods' => app(AccountingPeriodService::class)->periods(), 'budgets' => $budgets, 'project_costs' => $costs, 'accounts' => Account::where('status', 'active')->get(['id', 'uuid', 'name', 'currency', 'bank_name', 'opening_balance', 'current_balance']), 'reconciliations' => DB::table('bank_reconciliations')->get()];
            $result += ['expense_requests' => app(ExpenseApprovalService::class)->requests(),
                'operations' => DB::table('accounting_operations')->orderByDesc('id')->get()->map(function ($row) {
                    $row->payload = json_decode($row->payload, true);

                    return $row;
                }),
                'apartments' => DB::table('apartments')->whereNull('deleted_at')->select('id', 'project_id', 'township_id', 'apartment_code', 'book_cost_usd', 'cost_finalized')->get(),
                'sales' => DB::table('apartment_sales')->whereNull('deleted_at')->select('id', 'sale_id', 'apartment_id', 'customer_id', 'salesperson_id', 'commission_amount', 'status')->get(),
                'contracts' => DB::table('project_contracts')->whereNull('deleted_at')->get(['id', 'project_id', 'contract_number', 'contractor_name', 'contract_amount', 'currency_code', 'status']),
                'expenses_register' => DB::table('expenses')->whereNull('deleted_at')->whereNull('account_transaction_id')->get(['id', 'expense_number', 'amount', 'currency_code', 'approval_status']),
                'statement_lines' => DB::table('bank_statement_lines')->get(), 'cash_transactions' => DB::table('account_transactions')->where('status', 'posted')->get(['id', 'account_id', 'transaction_date', 'direction', 'amount', 'description']),
                'project_profitability' => $reporting->projectProfitability($from, $to)];
            $result += ['materials' => DB::table('materials')->whereNull('deleted_at')->get(['id', 'name']),
                'warehouses' => DB::table('warehouses')->whereNull('deleted_at')->get(['id', 'name'])];
        }

        return response()->json(['data' => $result])->header('Cache-Control', 'private, no-store');
    }

    private function scope(array $data): string
    {
        $dimensions = [(int) $data['project_id'], (int) ($data['township_id'] ?? 0), $data['phase'] ?? '', $data['building'] ?? '', $data['cost_category'] ?: 'other'];
        if (! empty($data['block_name'])) {
            $dimensions[] = $data['block_name'];
        }

        return hash('sha256', json_encode($dimensions));
    }

    public function account(Request $request)
    {
        $data = $request->validate(['uuid' => ['required', 'uuid'], 'code' => ['required', 'regex:/^[0-9]{4,8}$/'], 'name' => ['required', 'string', 'max:255'], 'type' => ['required', Rule::in(['asset', 'liability', 'equity', 'revenue', 'expense'])], 'parent_id' => ['nullable', 'integer', 'exists:ledger_accounts,id']]);
        $row = DB::transaction(function () use ($data) {
            DB::table('ledger_accounts')->orderBy('id')->lockForUpdate()->first();
            $existing = DB::table('ledger_accounts')->where('uuid', $data['uuid'])->first();
            if ($existing) {
                if ($existing->code !== $data['code'] || $existing->name !== $data['name'] || $existing->type !== $data['type'] || (int) $existing->parent_id !== (int) ($data['parent_id'] ?? 0)) {
                    $this->ledger->fail('This account ID already exists with different data.');
                }

                return $existing;
            }
            if (DB::table('ledger_accounts')->where('code', $data['code'])->exists()) {
                $this->ledger->fail('Account code must be unique.');
            }
            if (! empty($data['parent_id'])) {
                $parent = DB::table('ledger_accounts')->where('id', $data['parent_id'])->first();
                if ($parent->type !== $data['type'] || $parent->payment_account_id || DB::table('journal_lines')->where('ledger_account_id', $parent->id)->exists()) {
                    $this->ledger->fail('Parent must have the same account type and no posted/detail transactions.');
                }
            }
            DB::table('ledger_accounts')->insert([...$data, 'is_active' => true, 'created_at' => now(), 'updated_at' => now()]);

            return DB::table('ledger_accounts')->where('uuid', $data['uuid'])->first();
        });

        return response()->json(['data' => $row], 201);
    }

    public function journal(Request $request)
    {
        $this->requireEvidence($request);
        $data = $request->validate(['uuid' => ['required', 'uuid'], 'entry_date' => ['required', 'date_format:Y-m-d'], 'source_reference' => ['required', 'string', 'max:255'], 'description' => ['required', 'string', 'max:2000'], 'lines' => ['required', 'array', 'min:2', 'max:100'], 'lines.*.ledger_account_id' => ['required', 'integer'], 'lines.*.debit' => ['nullable', 'numeric', 'min:0'], 'lines.*.credit' => ['nullable', 'numeric', 'min:0'], 'lines.*.project_id' => ['nullable', 'integer'], 'lines.*.township_id' => ['nullable', 'integer'], 'lines.*.apartment_id' => ['nullable', 'integer'], 'lines.*.phase' => ['nullable', 'string', 'max:80'], 'lines.*.block_name' => ['nullable', 'string', 'max:80'], 'lines.*.building' => ['nullable', 'string', 'max:80'], 'lines.*.cost_category' => ['nullable', 'string', 'max:80'], 'lines.*.description' => ['nullable', 'string', 'max:2000']]);

        $data['evidence_uuid'] = $request->input('evidence_uuid');

        return response()->json(['data' => $this->ledger->draft($data, $request->user()->id)], 201);
    }

    public function postJournal(Request $request, string $uuid)
    {
        return response()->json(['data' => $this->ledger->post($uuid, $request->user()->id)]);
    }

    public function reverseJournal(Request $request, string $uuid)
    {
        $data = $request->validate(['date' => ['required', 'date_format:Y-m-d'], 'reason' => ['required', 'string', 'max:2000']]);

        return response()->json(['data' => $this->ledger->reverse($uuid, $data['date'], $data['reason'], $request->user()->id)]);
    }

    public function deleteDraft(Request $request, string $uuid)
    {
        DB::transaction(function () use ($request, $uuid) {
            $entry = DB::table('journal_entries')->where('uuid', $uuid)->lockForUpdate()->first();
            abort_unless($entry, 404);
            if ($entry->status !== 'draft' || (int) $entry->created_by !== $request->user()->id) {
                $this->ledger->fail('Only the creator can delete an unposted journal draft.');
            }
            DB::table('journal_entries')->where('id', $entry->id)->delete();
        });

        return response()->json(['message' => 'Draft deleted.']);
    }

    public function period(Request $request)
    {
        $data = $request->validate(['uuid' => ['required', 'uuid'], 'name' => ['required', 'string', 'max:255'], 'start_date' => ['required', 'date_format:Y-m-d'], 'end_date' => ['required', 'date_format:Y-m-d', 'after_or_equal:start_date']]);
        $row = DB::transaction(function () use ($data) {
            DB::table('ledger_accounts')->orderBy('id')->lockForUpdate()->first();
            if ($existing = DB::table('accounting_periods')->where('uuid', $data['uuid'])->first()) {
                if ($existing->name !== $data['name'] || $existing->start_date !== $data['start_date'] || $existing->end_date !== $data['end_date']) {
                    $this->ledger->fail('This period ID already exists with different data.');
                }

                return $existing;
            }
            if (DB::table('accounting_periods')->where('start_date', '<=', $data['end_date'])->where('end_date', '>=', $data['start_date'])->exists()) {
                $this->ledger->fail('Accounting periods cannot overlap.');
            }
            DB::table('accounting_periods')->insert([...$data, 'status' => 'open', 'created_at' => now(), 'updated_at' => now()]);

            return DB::table('accounting_periods')->where('uuid', $data['uuid'])->first();
        });

        return response()->json(['data' => $row], 201);
    }

    public function closePeriod(Request $request, string $uuid)
    {
        $request->validate(['confirmation' => ['required', 'in:CLOSE PERIOD']]);
        DB::transaction(function () use ($request, $uuid) {
            DB::table('ledger_accounts')->orderBy('id')->lockForUpdate()->first();
            $period = DB::table('accounting_periods')->where('uuid', $uuid)->lockForUpdate()->first();
            abort_unless($period, 404);
            if ($period->status === 'closed') {
                return;
            }
            if (DB::table('journal_entries')->where('status', 'draft')->whereBetween('entry_date', [$period->start_date, $period->end_date])->exists() || DB::table('supplier_invoices')->where('status', 'draft')->whereBetween('invoice_date', [$period->start_date, $period->end_date])->exists()) {
                $this->ledger->fail('Review or remove all draft journals and supplier invoices before closing.');
            }
            DB::table('accounting_periods')->where('id', $period->id)->update(['status' => 'closed', 'closed_by' => $request->user()->id, 'closed_at' => now(), 'updated_at' => now()]);
        });

        return response()->json(['message' => 'Period closed.']);
    }

    public function reopenPeriod(ReopenAccountingPeriodRequest $request, string $uuid, AccountingPeriodService $periods): JsonResponse
    {
        $data = $request->validated();

        return response()->json(['data' => $periods->reopen($uuid, $data['reason'], $request->user()->id)]);
    }

    public function splitPeriod(SplitAccountingPeriodRequest $request, string $uuid, AccountingPeriodService $periods): JsonResponse
    {
        return response()->json(['data' => $periods->split($uuid, $request->validated(), $request->user()->id)]);
    }

    public function order(Request $request)
    {
        $this->requireEvidence($request);
        $data = $request->validate([
            'uuid' => ['required', 'uuid'],
            'purchase_request_id' => ['required', 'integer', 'exists:purchase_requests,id'],
            'order_date' => ['required', 'date_format:Y-m-d'],
            'document_reference' => ['required', 'string', 'max:255'],
            'notes' => ['nullable', 'string', 'max:2000'],
            'items' => ['sometimes', 'array', 'list', 'min:1'],
            'items.*' => ['array:id,unit_price'],
            'items.*.id' => ['required', 'integer', 'distinct', 'min:1'],
            'items.*.unit_price' => ['required', 'numeric', 'decimal:0,2', 'min:0.01', 'max:9999999999.99'],
        ]);

        $data['evidence_uuid'] = $request->input('evidence_uuid');

        return response()->json(['data' => $this->procurement->order($data, $request->user()->id)], 201);
    }

    public function approveOrder(Request $request, string $uuid)
    {
        return response()->json(['data' => $this->procurement->approveOrder($uuid, $request->user()->id)]);
    }

    public function invoice(Request $request)
    {
        $this->requireEvidence($request);
        $data = $request->validate(['uuid' => ['required', 'uuid'], 'purchase_order_id' => ['required', 'integer', 'exists:purchase_orders,id'], 'invoice_number' => ['required', 'string', 'max:120'], 'invoice_date' => ['required', 'date_format:Y-m-d'], 'due_date' => ['required', 'date_format:Y-m-d', 'after_or_equal:invoice_date'], 'amount_usd' => ['required', 'numeric', 'gt:0'], 'document_reference' => ['required', 'string', 'max:255']]);

        $data['evidence_uuid'] = $request->input('evidence_uuid');

        return response()->json(['data' => $this->procurement->invoice($data, $request->user()->id)], 201);
    }

    public function approveInvoice(Request $request, string $uuid)
    {
        return response()->json(['data' => $this->procurement->approveInvoice($uuid, $request->user()->id)]);
    }

    public function payInvoice(Request $request, string $uuid)
    {
        $this->requireEvidence($request);
        $data = $request->validate(['uuid' => ['required', 'uuid'], 'account_id' => ['required', 'integer', 'exists:accounts,id'], 'amount_usd' => ['required', 'numeric', 'gt:0'], 'payment_date' => ['required', 'date_format:Y-m-d'], 'document_reference' => ['required', 'string', 'max:255']]);

        $data['evidence_uuid'] = $request->input('evidence_uuid');

        return response()->json(['data' => $this->procurement->pay($uuid, $data, $request->user()->id)], 201);
    }

    private function requireEvidence(Request $request): void
    {
        $request->validate(['evidence_uuid' => ['required', 'uuid']]);
        app(AccountingEvidenceService::class)->assertOwned($request->input('evidence_uuid'), $request->user()->id);
    }

    private function removeProcurementDraft(string $table, string $uuid, int $actor): void
    {
        DB::transaction(function () use ($table, $uuid, $actor) {
            DB::table('ledger_accounts')->orderBy('id')->lockForUpdate()->first();
            $row = DB::table($table)->where('uuid', $uuid)->lockForUpdate()->first();
            abort_unless($row, 404);
            if ($row->status !== 'draft' || (int) $row->created_by !== $actor) {
                $this->ledger->fail('Only the creator can delete an unapproved procurement draft.');
            }
            DB::table($table)->where('id', $row->id)->delete();
            if ($table === 'purchase_orders') {
                PurchaseRequest::findOrFail($row->purchase_request_id)->touch();
            }
        }, 3);
    }

    public function deleteOrder(Request $request, string $uuid)
    {
        $this->removeProcurementDraft('purchase_orders', $uuid, $request->user()->id);

        return response()->json(['message' => 'Draft deleted.']);
    }

    public function deleteInvoice(Request $request, string $uuid)
    {
        $this->removeProcurementDraft('supplier_invoices', $uuid, $request->user()->id);

        return response()->json(['message' => 'Draft deleted.']);
    }

    public function budget(Request $request)
    {
        $data = $request->validate(['uuid' => ['required', 'uuid'], 'project_id' => ['required', 'integer', 'exists:projects,id'], 'township_id' => ['nullable', 'integer', 'exists:townships,id'], 'phase' => ['nullable', 'string', 'max:80'], 'block_name' => ['nullable', 'string', 'max:80'], 'building' => ['nullable', 'string', 'max:80'], 'cost_category' => ['required', 'string', 'max:80'], 'amount_usd' => ['required', 'numeric', 'min:0'], 'area_sqm' => ['nullable', 'numeric', 'gt:0'], 'notes' => ['nullable', 'string', 'max:2000']]);
        if (! empty($data['township_id']) && ! DB::table('townships')->where('id', $data['township_id'])->where('project_id', $data['project_id'])->whereNull('deleted_at')->exists()) {
            $this->ledger->fail('Township must belong to the selected project.');
        }
        $row = DB::transaction(function () use ($data, $request) {
            DB::table('ledger_accounts')->orderBy('id')->lockForUpdate()->first();
            $scope = $this->scope($data);
            $existing = DB::table('project_budgets')->where('uuid', $data['uuid'])->first();
            if (DB::table('project_budgets')->where('scope_key', $scope)->when($existing, fn ($q) => $q->where('id', '!=', $existing->id))->exists()) {
                $this->ledger->fail('A budget already exists for this project, township, phase, building and category. Edit that budget instead.');
            }
            DB::table('project_budgets')->updateOrInsert(['uuid' => $data['uuid']], [...$data, 'phase' => $data['phase'] ?? '', 'building' => $data['building'] ?? '', 'amount_usd' => Money::decimal(Money::cents($data['amount_usd'])), 'scope_key' => $scope, 'created_by' => $existing->created_by ?? $request->user()->id, 'created_at' => $existing->created_at ?? now(), 'updated_at' => now()]);

            return DB::table('project_budgets')->where('uuid', $data['uuid'])->first();
        });

        return response()->json(['data' => $row]);
    }

    public function deleteBudget(string $uuid)
    {
        DB::table('project_budgets')->where('uuid', $uuid)->delete();

        return response()->json(['message' => 'Budget deleted.']);
    }

    public function reconciliation(Request $request)
    {
        $data = $request->validate(['uuid' => ['required', 'uuid'], 'account_id' => ['required', 'integer', 'exists:accounts,id'], 'statement_date' => ['required', 'date_format:Y-m-d', 'before_or_equal:today'], 'statement_balance' => ['required', 'numeric'], 'outstanding_deposits' => ['required', 'numeric', 'min:0'], 'outstanding_payments' => ['required', 'numeric', 'min:0'], 'document_reference' => ['required', 'string', 'max:255']]);
        $row = DB::transaction(function () use ($request, $data) {
            $account = Account::lockForUpdate()->findOrFail($data['account_id']);
            if ($existing = DB::table('bank_reconciliations')->where('uuid', $data['uuid'])->first()) {
                if ((int) $existing->created_by !== $request->user()->id || (int) $existing->account_id !== (int) $data['account_id'] || $existing->statement_date !== $data['statement_date'] || $existing->document_reference !== $data['document_reference']) {
                    $this->ledger->fail('This statement ID is already in use.');
                }
                foreach (['statement_balance', 'outstanding_deposits', 'outstanding_payments'] as $field) {
                    if (Money::cents($existing->$field) !== Money::cents($data[$field])) {
                        $this->ledger->fail('This statement ID is already in use.');
                    }
                }

                return $existing;
            }
            $mapping = DB::table('ledger_accounts')->where('payment_account_id', $account->id)->first();
            if (! $mapping || $data['statement_date'] < $mapping->opening_date) {
                $this->ledger->fail('Statement date must not be before the accounting cutover date.');
            }
            $book = Money::cents($mapping->opening_amount_native);
            foreach ($account->transactions()->where('id', '>', $mapping->opening_last_transaction_id)->whereIn('status', ['posted', 'reversed'])->whereDate('transaction_date', '<=', $data['statement_date'])->get() as $tx) {
                $book += ($tx->direction === 'in' ? 1 : -1) * Money::cents($tx->amount);
            }
            $difference = Money::cents($data['statement_balance']) + Money::cents($data['outstanding_deposits']) - Money::cents($data['outstanding_payments']) - $book;
            DB::table('bank_reconciliations')->insert([...$data, 'book_balance' => Money::decimal($book), 'difference' => Money::decimal($difference), 'status' => $difference === 0 ? 'matched' : 'unmatched', 'created_by' => $request->user()->id, 'created_at' => now(), 'updated_at' => now()]);

            return DB::table('bank_reconciliations')->where('uuid', $data['uuid'])->first();
        });

        return response()->json(['data' => $row]);
    }
}
