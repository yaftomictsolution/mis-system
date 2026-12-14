<?php

namespace App\Services;

use App\Models\ApartmentSale;
use App\Models\Expense;
use App\Models\User;
use App\Notifications\InventoryRequestApprovalRequiredNotification;
use App\Support\AccountingMoney as Money;
use Illuminate\Support\Facades\DB;

class AccountingOperationsService
{
    public const KINDS = ['project_cost', 'project_cost_payment', 'opening_inventory', 'apartment_cost', 'resale_terms', 'sale_cancellation', 'customer_refund',
        'resale_seller_payment', 'seller_recovery', 'contractor_bill', 'contractor_payment', 'retention_release',
        'contractor_advance', 'expense_payment', 'adjustment', 'fiscal_close'];

    public function __construct(private AccountingService $ledger, private AccountLedgerService $cash) {}

    public function draft(array $data, int $actor): object
    {
        return DB::transaction(function () use ($data, $actor) {
            DB::table('ledger_accounts')->orderBy('id')->lockForUpdate()->first();
            $hash = hash('sha256', json_encode($data));
            if ($row = DB::table('accounting_operations')->where('uuid', $data['uuid'])->first()) {
                if ((int) $row->created_by !== $actor || $row->request_hash !== $hash) {
                    $this->ledger->fail('This request ID is already used for different data.');
                }

                return $row;
            }
            app(AccountingEvidenceService::class)->assertOwned($data['evidence_uuid'], $actor);
            $this->ledger->assertOpen($data['entry_date']);
            if ($data['kind'] === 'expense_payment') {
                $expense = Expense::findOrFail($data['payload']['expense_id']);
                $data['payload']['expense_snapshot'] = $this->expenseSnapshot($expense);
                $data['payload']['expense_details'] = ['amount' => $expense->amount, 'currency' => $expense->currency_code,
                    'account' => DB::table('accounts')->where('id', $expense->account_id)->value('name'),
                    'recipient' => $expense->money_recipient, 'date' => $expense->expense_date?->toDateString()];
            }
            if (in_array($data['kind'], ['contractor_bill', 'contractor_advance', 'contractor_payment', 'retention_release'])) {
                $contract = DB::table('project_contracts')->where('id', $data['payload']['contract_id'])->whereNull('deleted_at')->first();
                if (! $contract) {
                    $this->ledger->fail('Contract not found.');
                }
                $data['payload']['contract_snapshot'] = $this->contractSnapshot($contract);
                $data['payload']['contract_details'] = ['contract' => $contract->contract_number, 'contractor' => $contract->contractor_name,
                    'amount' => $contract->contract_amount, 'currency' => $contract->currency_code, 'retention' => $contract->retention_percent, 'advance' => $contract->advance_amount ?? 0];
            }
            DB::table('accounting_operations')->insert([...$data, 'payload' => json_encode($data['payload']), 'request_hash' => $hash,
                'status' => 'draft', 'created_by' => $actor, 'created_at' => now(), 'updated_at' => now()]);
            $this->notify('accounting.post', 'Accounting request awaiting review', $data['reference'], $actor, $data['uuid']);

            return DB::table('accounting_operations')->where('uuid', $data['uuid'])->first();
        });
    }

    private function notify(string $permission, string $title, string $reference, ?int $except = null, ?string $uuid = null): void
    {
        $url = '/accounting?tab=operations'.($uuid ? '&request='.$uuid : '');
        foreach (User::where('status', 'active')->get() as $user) {
            if ((int) $user->id !== $except && ($user->hasRole('Admin') || $user->can($permission))) {
                $user->notify(new InventoryRequestApprovalRequiredNotification([
                    'title' => $title, 'message' => $reference, 'category' => 'accounting', 'action_url' => $url, 'url' => $url]));
            }
        }
    }

    public function approve(string $uuid, int $actor, bool $reject = false): object
    {
        return DB::transaction(function () use ($uuid, $actor, $reject) {
            DB::table('ledger_accounts')->orderBy('id')->lockForUpdate()->first();
            $row = DB::table('accounting_operations')->where('uuid', $uuid)->lockForUpdate()->first();
            abort_unless($row, 404);
            if ($row->status !== 'draft') {
                return $row;
            }
            if ((int) $row->created_by === $actor) {
                $this->ledger->fail('A different authorized user must review this request.');
            }
            DB::table('accounting_operations')->where('id', $row->id)->update(['status' => $reject ? 'rejected' : 'approved',
                'approved_by' => $actor, 'approved_at' => now(), 'updated_at' => now()]);
            if (! $reject) {
                $this->notify('accounting.manage', 'Accounting request approved for posting', $row->reference);
            }

            return DB::table('accounting_operations')->where('id', $row->id)->first();
        });
    }

    public function approveAndProcess(string $uuid, int $actor): object
    {
        return DB::transaction(function () use ($uuid, $actor): object {
            DB::table('ledger_accounts')->orderBy('id')->lockForUpdate()->first();
            $row = DB::table('accounting_operations')->where('uuid', $uuid)->lockForUpdate()->first();
            abort_unless($row, 404);
            if ((int) $row->created_by === $actor) {
                $this->ledger->fail('A different authorized user must review this request.');
            }
            if ($row->status === 'posted') {
                return $row;
            }
            if (! in_array($row->status, ['draft', 'approved'], true)) {
                $this->ledger->fail('Only a pending request can be approved and processed.');
            }
            app(AccountingEvidenceService::class)->assertOwned((string) $row->evidence_uuid, (int) $row->created_by);
            if ($row->status === 'draft') {
                DB::table('accounting_operations')->where('id', $row->id)->update(['status' => 'approved', 'approved_by' => $actor, 'approved_at' => now(), 'updated_at' => now()]);
            }

            $processed = $this->post($uuid, $actor);
            DB::afterCommit(function () use ($row): void {
                $requester = User::query()->find($row->created_by);
                if (! $requester) {
                    return;
                }
                try {
                    $requester->notify(new InventoryRequestApprovalRequiredNotification([
                        'title' => 'Accounting request approved and processed', 'message' => $row->reference,
                        'category' => 'accounting', 'action_url' => '/accounting?tab=operations&request='.$row->uuid, 'url' => '/accounting?tab=operations&request='.$row->uuid,
                    ]));
                } catch (\Throwable $error) {
                    report($error);
                }
            });

            return $processed;
        }, 3);
    }

    public function balance(string $code, array $scope): int
    {
        $query = DB::table('journal_lines as l')->join('journal_entries as j', 'j.id', '=', 'l.journal_entry_id')
            ->where('j.status', 'posted')->where('l.ledger_account_id', $this->ledger->accountId($code));
        foreach ($scope as $key => $value) {
            $query->where('l.'.$key, $value);
        }

        return $query->get(['l.debit', 'l.credit'])->sum(fn ($r) => Money::cents($r->debit) - Money::cents($r->credit));
    }

    private function expenseSnapshot(Expense $expense): string
    {
        return hash('sha256', json_encode([$expense->amount, $expense->currency_code, $expense->account_id,
            $expense->expense_date?->toDateString(), $expense->money_recipient, $expense->expense_description]));
    }

    private function contractSnapshot(object $contract): string
    {
        return hash('sha256', json_encode([$contract->project_id, $contract->township_id, $contract->contract_amount,
            $contract->currency_code, $contract->retention_percent, $contract->advance_amount ?? 0, $contract->status]));
    }

    public function post(string $uuid, int $actor): object
    {
        return DB::transaction(function () use ($uuid, $actor) {
            DB::table('ledger_accounts')->orderBy('id')->lockForUpdate()->first();
            $row = DB::table('accounting_operations')->where('uuid', $uuid)->lockForUpdate()->first();
            abort_unless($row, 404);
            if ($row->status === 'posted') {
                return $row;
            }
            if ($row->status !== 'approved') {
                $this->ledger->fail('This request must be approved before posting.');
            }
            $this->ledger->assertOpen($row->entry_date);
            $p = json_decode($row->payload, true);
            $dimensions = array_intersect_key($p, array_flip(['project_id', 'township_id', 'phase', 'building', 'block_name', 'cost_category', 'apartment_id']));
            if (! empty($p['township_id']) && DB::table('townships')->where('id', $p['township_id'])->value('project_id') != ($p['project_id'] ?? null)) {
                $this->ledger->fail('The township must belong to the selected project.');
            }
            $amount = Money::cents($p['amount_usd'] ?? 0);
            $lines = [];
            $entry = null;
            $sale = null;
            if (! empty($p['contract_id'])) {
                $contract = DB::table('project_contracts')->where('id', $p['contract_id'])->whereNull('deleted_at')->lockForUpdate()->first();
                if (! $contract || ($p['contract_snapshot'] ?? '') !== $this->contractSnapshot($contract)) {
                    $this->ledger->fail('The contract changed after submission. Submit a new request for review.');
                }
                if ($contract->currency_code !== 'USD') {
                    $this->ledger->fail('AFN contract bills require a reviewed USD conversion. This workflow currently supports USD contracts.');
                }
            }
            if (in_array($row->kind, ['resale_terms', 'sale_cancellation', 'customer_refund', 'resale_seller_payment', 'seller_recovery'])) {
                $sale = ApartmentSale::query()->lockForUpdate()->findOrFail($p['apartment_sale_id']);
                $dimensions = app(SaleRevenueService::class)->dimensions($sale);
                if ($sale->sale_date && $row->entry_date < $sale->sale_date->toDateString()) {
                    $this->ledger->fail('The request date cannot precede the sale.');
                }
                $latest = DB::table('journal_lines as l')->join('journal_entries as j', 'j.id', '=', 'l.journal_entry_id')->where('l.apartment_sale_id', $sale->id)->where('j.status', 'posted')->max('j.entry_date');
                if ($latest && $latest > $row->entry_date) {
                    $this->ledger->fail('The request date cannot precede an existing sale receipt or journal.');
                }
            }
            $line = function ($code, $debit, $credit = 0) use (&$dimensions) {
                return ['ledger_account_id' => $this->ledger->accountId($code), 'debit' => Money::decimal($debit),
                    'credit' => Money::decimal($credit), ...$dimensions];
            };
            switch ($row->kind) {
                case 'resale_terms':
                    if ($sale->revenue_journal_id || ! $sale->seller_customer_id || $amount <= 0 || $amount > app(SaleRevenueService::class)->companyTarget($sale)) {
                        $this->ledger->fail('Set a positive commission for an unrecognized resale, within the company collection amount.');
                    }
                    $sale->forceFill(['commission_amount' => Money::decimal($amount)])->saveQuietly();
                    break;
                case 'sale_cancellation':
                    if ($sale->accounting_cancelled_at) {
                        $this->ledger->fail('This sale has already been cancelled.');
                    }
                    if ($sale->deed_status === 'issued') {
                        $this->ledger->fail('An issued deed must be legally revoked before cancellation.');
                    }
                    if ($sale->key_handover_status === 'handed_over' && empty($p['keys_returned'])) {
                        $this->ledger->fail('Confirm that keys were returned and attach the cancellation agreement.');
                    }
                    $scope = ['apartment_sale_id' => $sale->id];
                    $receivable = max(0, $this->balance('1200', $scope));
                    $advance = max(0, -$this->balance('2200', $scope));
                    $refund = $advance;
                    if ($sale->revenue_journal_id) {
                        $target = app(SaleRevenueService::class)->companyTarget($sale);
                        $refund = $target - $receivable;
                        if ($sale->seller_customer_id) {
                            $commission = Money::cents($sale->recognized_company_revenue);
                            $sellerDue = max(0, -$this->balance('2800', $scope));
                            $sellerPaid = $target - $commission - $sellerDue;
                            if ($commission) {
                                $lines[] = $line('4400', $commission);
                            }
                            if ($sellerDue) {
                                $lines[] = $line('2800', $sellerDue);
                            }
                            if ($sellerPaid > 0) {
                                $lines[] = $line('1210', $sellerPaid);
                            }
                        } else {
                            $lines[] = $line('4100', Money::cents($sale->recognized_company_revenue));
                        }
                        if ($receivable) {
                            $lines[] = $line('1200', 0, $receivable);
                        }
                    } elseif ($advance) {
                        $lines[] = $line('2200', $advance);
                    }
                    if ($refund < 0) {
                        $this->ledger->fail('Customer balances need review before cancellation.');
                    }
                    if ($refund) {
                        $lines[] = $line('2900', 0, $refund);
                    }
                    $cost = max(0, $this->balance('5100', $scope));
                    if ($cost) {
                        $lines[] = $line('1600', $cost);
                        $lines[] = $line('5100', 0, $cost);
                    }
                    $sale->forceFill(['accounting_cancelled_at' => now(), 'cancellation_operation_id' => $row->id,
                        'status' => 'cancelled', 'key_handover_status' => 'not_handed_over'])->saveQuietly();
                    // Never delete contracts, receipts or ownership history during cancellation.
                    DB::table('apartments')->where('id', $sale->apartment_id)->update(['status' => $sale->seller_customer_id ? 'sold' : 'available', 'updated_at' => now()]);
                    break;
                case 'project_cost':
                    if (empty($p['project_id']) || $amount <= 0) {
                        $this->ledger->fail('Select a project and enter a positive cost.');
                    }
                    $dimensions['description'] = 'Cost:'.$row->id;
                    $lines = [$line('1500', $amount), $line('2100', 0, $amount)];
                    break;
                case 'project_cost_payment':
                    $source = DB::table('accounting_operations')->where('id', $p['source_operation_id'])->where('kind', 'project_cost')->where('status', 'posted')->first();
                    if (! $source) {
                        $this->ledger->fail('Select a posted project cost request.');
                    }
                    $sourcePayload = json_decode($source->payload, true);
                    $dimensions = [...array_intersect_key($sourcePayload, array_flip(['project_id', 'township_id', 'phase', 'block_name', 'building'])), 'description' => 'Cost:'.$source->id];
                    if ($amount <= 0 || $amount > -$this->balance('2100', ['description' => 'Cost:'.$source->id])) {
                        $this->ledger->fail('Payment exceeds this project cost payable.');
                    }
                    $posting = $this->cash->postModuleTransaction((int) $p['account_id'], $amount / 100, 'USD', 'out', 'accounting',
                        'accounting_controlled_payment', $row->uuid, $row->description, 'bank_transfer', $row->entry_date, $actor,
                        ['offset_code' => '2100', 'dimensions' => $dimensions, 'accounting_operation_id' => $row->id]);
                    $entry = DB::table('journal_entries')->where('source_key', 'cash:'.$posting['transaction']->uuid)->first();
                    break;
                case 'opening_inventory':
                    $stock = DB::table('warehouse_material_stocks')->where('warehouse_id', $p['warehouse_id'])->where('material_id', $p['material_id'])->lockForUpdate()->first();
                    if (! $stock || (float) $stock->qty_on_hand <= 0 || $amount <= 0 || DB::table('inventory_valuations')->where('warehouse_id', $p['warehouse_id'])->where('material_id', $p['material_id'])->exists()) {
                        $this->ledger->fail('Opening valuation requires existing unvalued physical stock and a positive total cost.');
                    }
                    app(InventoryValuationService::class)->receive('opening:'.$row->uuid, $p['material_id'], $p['warehouse_id'], (float) $stock->qty_on_hand, $amount, $row->entry_date);
                    $lines = [$line('1300', $amount), $line('3900', 0, $amount)];
                    break;
                case 'apartment_cost':
                    $apartment = DB::table('apartments')->where('id', $p['apartment_id'])->whereNull('deleted_at')->lockForUpdate()->first();
                    if (! $apartment || $apartment->cost_finalized || $amount <= 0 || (int) $apartment->project_id !== (int) ($p['project_id'] ?? 0)) {
                        $this->ledger->fail('Select an apartment in this project whose cost is not finalized.');
                    }
                    $scope = ['project_id' => $apartment->project_id];
                    foreach (['township_id', 'phase', 'building'] as $key) {
                        if (! empty($p[$key])) {
                            $scope[$key] = $p[$key];
                        }
                    }
                    if ($amount > $this->balance('1500', $scope)) {
                        $this->ledger->fail('Apartment cost exceeds unallocated construction cost in the selected scope.');
                    }
                    $lines = [$line('1600', $amount), $line('1500', 0, $amount)];
                    DB::table('apartments')->where('id', $apartment->id)->update(['book_cost_usd' => Money::decimal($amount), 'cost_finalized' => true, 'updated_at' => now()]);
                    break;
                case 'contractor_bill':
                    $contract = DB::table('project_contracts')->where('id', $p['contract_id'])->whereNull('deleted_at')->lockForUpdate()->first();
                    if (! $contract || $contract->currency_code !== 'USD' || ! in_array($contract->status, ['active', 'completed'])) {
                        $this->ledger->fail('Select an active USD contract. AFN bills require a reviewed USD conversion.');
                    }
                    $billed = $this->balance('1500', ['description' => 'Contract:'.$contract->id]);
                    if ($amount <= 0 || $amount + $billed > Money::cents($contract->contract_amount)) {
                        $this->ledger->fail('Bill exceeds the remaining contract value.');
                    }
                    $dimensions = ['project_id' => $contract->project_id, 'township_id' => $contract->township_id, 'description' => 'Contract:'.$contract->id, 'cost_category' => 'subcontractors'];
                    $retained = (int) round($amount * (float) $contract->retention_percent / 100);
                    $advance = max(0, $this->balance('1800', ['description' => 'Contract:'.$contract->id]));
                    $applied = min($advance, $amount - $retained);
                    $lines = [$line('1500', $amount)];
                    if ($amount - $retained - $applied > 0) {
                        $lines[] = $line('2100', 0, $amount - $retained - $applied);
                    }
                    if ($retained) {
                        $lines[] = $line('2810', 0, $retained);
                    }
                    if ($applied) {
                        $lines[] = $line('1800', 0, $applied);
                    }
                    break;
                case 'contractor_advance':
                    if ($contract->currency_code !== 'USD' || $contract->status !== 'active') {
                        $this->ledger->fail('Advances currently require an active USD contract.');
                    }
                    $previous = DB::table('journal_lines as l')->join('journal_entries as j', 'j.id', '=', 'l.journal_entry_id')
                        ->where('j.status', 'posted')->where('l.description', 'Contract:'.$contract->id)->where('l.ledger_account_id', $this->ledger->accountId('1800'))->sum('l.debit');
                    if ($amount <= 0 || $amount + Money::cents($previous) > Money::cents($contract->advance_amount ?? 0)) {
                        $this->ledger->fail('Advance exceeds the amount agreed in this contract.');
                    }
                    $dimensions = ['project_id' => $contract->project_id, 'township_id' => $contract->township_id, 'description' => 'Contract:'.$contract->id];
                    $posting = $this->cash->postModuleTransaction((int) $p['account_id'], $amount / 100, 'USD', 'out', 'accounting',
                        'accounting_controlled_payment', $row->uuid, $row->description, 'bank_transfer', $row->entry_date, $actor,
                        ['offset_code' => '1800', 'dimensions' => $dimensions, 'accounting_operation_id' => $row->id]);
                    $entry = DB::table('journal_entries')->where('source_key', 'cash:'.$posting['transaction']->uuid)->first();
                    break;
                case 'retention_release':
                    $contract = DB::table('project_contracts')->where('id', $p['contract_id'])->whereNull('deleted_at')->first();
                    if (! $contract) {
                        $this->ledger->fail('Contract not found.');
                    }
                    $dimensions = ['description' => 'Contract:'.$contract->id, 'project_id' => $contract->project_id];
                    if ($amount <= 0 || $amount > -$this->balance('2810', ['description' => 'Contract:'.$contract->id])) {
                        $this->ledger->fail('Release exceeds retained contractor funds.');
                    }
                    $lines = [$line('2810', $amount), $line('2100', 0, $amount)];
                    break;
                case 'expense_payment':
                    $expense = Expense::query()->lockForUpdate()->findOrFail($p['expense_id']);
                    if ($expense->account_transaction_id) {
                        $this->ledger->fail('This expense already has a payment.');
                    }
                    if (($p['expense_snapshot'] ?? '') !== $this->expenseSnapshot($expense)) {
                        $this->ledger->fail('This expense changed after submission. Create a new request so the reviewer sees the current amount and account.');
                    }
                    $account = DB::table('ledger_accounts')->where('id', $p['expense_account_id'])->where('type', 'expense')->first();
                    if (! $account) {
                        $this->ledger->fail('Select an expense ledger account.');
                    }
                    $expense->forceFill(['approval_status' => 'approved', 'approved_by' => $row->approved_by,
                        'evidence_uuid' => $row->evidence_uuid, 'ledger_account_id' => $account->id, 'project_id' => $p['project_id'] ?? null])->saveQuietly();
                    $this->cash->syncExpensePosting($expense, $actor);
                    $entry = DB::table('journal_entries')->where('source_key', 'cash:'.$expense->fresh()->accountTransaction->uuid)->first();
                    break;
                case 'adjustment':
                    $lines = $this->ledger->validateLines($p['lines'] ?? [], true);
                    break;
                case 'fiscal_close':
                    $period = DB::table('accounting_periods')->where('id', $p['period_id'])->lockForUpdate()->first();
                    if (! $period || $period->status !== 'open' || $period->end_date !== $row->entry_date || $period->end_date > now()->toDateString()) {
                        $this->ledger->fail('Select an ended open period and use its end date.');
                    }
                    if (DB::table('journal_entries')->where('status', 'draft')->where('entry_date', '<=', $period->end_date)->exists()
                        || DB::table('supplier_invoices')->where('status', 'draft')->where('invoice_date', '<=', $period->end_date)->exists()
                        || DB::table('accounting_operations')->where('id', '!=', $row->id)->whereIn('status', ['draft', 'approved'])->where('entry_date', '<=', $period->end_date)->exists()
                        || Expense::query()->whereNull('account_transaction_id')->where('approval_status', 'pending')->where('expense_date', '<=', $period->end_date)->exists()) {
                        $this->ledger->fail('Resolve earlier pending requests and journals before closing.');
                    }
                    $net = 0;
                    foreach ($this->ledger->report('0001-01-01', $period->end_date)['trial_balance'] as $r) {
                        if (! in_array($r['type'], ['revenue', 'expense'])) {
                            continue;
                        }
                        $balance = Money::cents($r['debit']) - Money::cents($r['credit']);
                        if (! $balance) {
                            continue;
                        }
                        $lines[] = ['ledger_account_id' => $r['id'], 'debit' => Money::decimal(max(0, -$balance)), 'credit' => Money::decimal(max(0, $balance))];
                        $net -= $balance;
                    }
                    if ($net) {
                        $lines[] = $line('3200', max(0, -$net), max(0, $net));
                    }
                    DB::table('accounting_periods')->where('id', $period->id)->update(['closed_by' => $actor, 'closed_at' => now(), 'updated_at' => now()]);
                    break;
                default:
                    if ($amount <= 0) {
                        $this->ledger->fail('Enter a positive amount.');
                    }
                    $code = match ($row->kind) {
                        'customer_refund' => '2900', 'resale_seller_payment' => '2800', 'seller_recovery' => '1210', 'contractor_payment' => '2100'
                    };
                    $scope = $sale ? ['apartment_sale_id' => $sale->id] : ['description' => 'Contract:'.(int) $p['contract_id']];
                    $available = $this->balance($code, $scope) * ($row->kind === 'seller_recovery' ? 1 : -1);
                    if ($amount > $available) {
                        $this->ledger->fail('Payment exceeds the outstanding approved balance.');
                    }
                    if ($row->kind === 'customer_refund' && ! $sale->accounting_cancelled_at) {
                        $this->ledger->fail('Approve and post the cancellation before refunding.');
                    }
                    if (! $sale) {
                        $contract = DB::table('project_contracts')->where('id', $p['contract_id'])->whereNull('deleted_at')->first();
                        if (! $contract) {
                            $this->ledger->fail('Contract not found.');
                        }
                        $dimensions = [...$scope, 'project_id' => $contract->project_id];
                    }
                    $posting = $this->cash->postModuleTransaction((int) $p['account_id'], $amount / 100, 'USD',
                        $row->kind === 'seller_recovery' ? 'in' : 'out', 'accounting', 'accounting_controlled_payment', $row->uuid,
                        $row->description, 'bank_transfer', $row->entry_date, $actor,
                        ['offset_code' => $code, 'dimensions' => $dimensions, 'accounting_operation_id' => $row->id]);
                    $entry = DB::table('journal_entries')->where('source_key', 'cash:'.$posting['transaction']->uuid)->first();
            }
            if ($lines) {
                $entry = $this->ledger->automatic('operation:'.$uuid, $row->entry_date, $row->reference,
                    $row->description, $lines, $actor, $row->kind);
            }
            if ($entry) {
                DB::table('journal_entries')->where('id', $entry->id)->update(['evidence_uuid' => $row->evidence_uuid]);
            }
            if ($row->kind === 'apartment_cost') {
                $sales = ApartmentSale::query()->where('apartment_id', $p['apartment_id'])
                    ->whereNotNull('revenue_journal_id')->whereNull('accounting_cancelled_at')
                    ->where('sale_kind', '!=', 'resale')->whereNull('seller_customer_id')->lockForUpdate()->get();
                if ($sales->count() > 1) {
                    $this->ledger->fail('Multiple company sales exist for this apartment. Review ownership before finalizing cost.');
                }
                foreach ($sales as $recognizedSale) {
                    app(SaleRevenueService::class)->recognizeCost($recognizedSale, $row->entry_date, $actor, $row->evidence_uuid);
                }
            }
            if (in_array($row->kind, ['contractor_advance', 'contractor_payment'])) {
                // Link the existing contract register to this already-posted cash voucher, without posting cash twice.
                DB::table('project_contract_payments')->insert(['uuid' => $row->uuid, 'payment_number' => 'ACP-'.$row->id,
                    'project_contract_id' => $contract->id, 'project_id' => $contract->project_id, 'account_id' => $p['account_id'],
                    'account_transaction_id' => $posting['transaction']->id, 'contractor_name' => $contract->contractor_name,
                    'amount' => Money::decimal($amount), 'currency_code' => 'USD', 'payment_date' => $row->entry_date,
                    'payment_method' => 'approved_accounting_request', 'notes' => $row->reference, 'status' => 'posted', 'created_at' => now(), 'updated_at' => now()]);
                $paid = DB::table('project_contract_payments')->where('project_contract_id', $contract->id)->where('status', '!=', 'void')->whereNull('deleted_at')->sum('amount');
                DB::table('project_contracts')->where('id', $contract->id)->update(['paid_amount' => $paid,
                    'payable_amount' => Money::decimal(max(0, Money::cents($contract->contract_amount) - Money::cents($paid))), 'updated_at' => now()]);
            }
            if ($row->kind === 'fiscal_close') {
                DB::table('accounting_periods')->where('id', $p['period_id'])->update(['status' => 'closed']);
            }
            DB::table('accounting_operations')->where('id', $row->id)->update(['status' => 'posted', 'posted_by' => $actor, 'posted_at' => now(), 'journal_id' => $entry?->id, 'updated_at' => now()]);

            return DB::table('accounting_operations')->where('id', $row->id)->first();
        }, 3);
    }
}
