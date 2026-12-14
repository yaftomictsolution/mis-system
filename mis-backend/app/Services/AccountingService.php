<?php

namespace App\Services;

use App\Models\Account;
use App\Models\AccountTransaction;
use App\Models\ApartmentSale;
use App\Models\SalaryPayment;
use App\Support\AccountingMoney as Money;
use Database\Seeders\AccountingSetupSeeder;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Illuminate\Validation\ValidationException;

class AccountingService
{
    public function fail(string $message): never
    {
        throw ValidationException::withMessages(['accounting' => $message]);
    }

    public function accountId(string $code): int
    {
        $id = DB::table('ledger_accounts')->where('code', $code)->value('id');

        if (! $id) {
            $this->ensureDefaultLedgerSetup($code);
            $id = DB::table('ledger_accounts')->where('code', $code)->value('id');
        }

        if (! $id) {
            $this->fail('Set up the Chart of Accounts before posting payments.');
        }

        return (int) $id;
    }

    public function assertOpen(string $date): void
    {
        $this->ensureDefaultLedgerSetup();
        $period = DB::table('accounting_periods')->where('start_date', '<=', $date)->where('end_date', '>=', $date)->lockForUpdate()->first();
        if (! $period || $period->status !== 'open') {
            $this->fail('The transaction date must belong to an open accounting period.');
        }
    }

    public function validateLines(array $lines, bool $manual = false): array
    {
        if (count($lines) < 2) {
            $this->fail('A journal requires at least two lines.');
        }
        $debit = $credit = 0;
        $normalized = [];
        foreach ($lines as $line) {
            $account = DB::table('ledger_accounts')->where('id', $line['ledger_account_id'])->first();
            if (! $account || ! $account->is_active) {
                $this->fail('Every journal account must be active.');
            }
            if (DB::table('ledger_accounts')->where('parent_id', $account->id)->exists()) {
                $this->fail('Post to a detail account, not a parent account.');
            }
            if ($manual && ($account->payment_account_id || in_array($account->code, ['1100', '1110']))) {
                $this->fail('Use the operational payment forms for cash or bank movements. Manual journals cannot change payment balances.');
            }
            $d = Money::cents($line['debit'] ?? 0);
            $c = Money::cents($line['credit'] ?? 0);
            if ($d < 0 || $c < 0 || ($d > 0) === ($c > 0)) {
                $this->fail('Each line must contain either a positive debit or a positive credit, not both.');
            }
            $project = $line['project_id'] ?? null;
            $township = $line['township_id'] ?? null;
            $apartment = $line['apartment_id'] ?? null;
            if ($project && ! DB::table('projects')->where('id', $project)->whereNull('deleted_at')->exists()) {
                $this->fail('Project does not exist.');
            }
            if ($township && ! DB::table('townships')->where('id', $township)->where('project_id', $project)->whereNull('deleted_at')->exists()) {
                $this->fail('Township must belong to the selected project.');
            }
            if ($apartment && ! DB::table('apartments')->where('id', $apartment)->where('project_id', $project)->when($township, fn ($q) => $q->where('township_id', $township))->whereNull('deleted_at')->exists()) {
                $this->fail('Apartment must belong to the selected project and township.');
            }
            $normalized[] = ['ledger_account_id' => $account->id, 'debit' => Money::decimal($d), 'credit' => Money::decimal($c), 'project_id' => $project, 'township_id' => $township, 'apartment_id' => $apartment, 'apartment_sale_id' => $line['apartment_sale_id'] ?? null, 'customer_id' => $line['customer_id'] ?? null, 'cost_category' => $line['cost_category'] ?? null, 'phase' => $line['phase'] ?? '', 'building' => $line['building'] ?? '', 'block_name' => $line['block_name'] ?? '', 'description' => $line['description'] ?? null];
            $debit += $d;
            $credit += $c;
        }
        if ($debit !== $credit) {
            $this->fail('Total debits must exactly equal total credits.');
        }

        return $normalized;
    }

    public function draft(array $data, int $actor): object
    {
        return DB::transaction(function () use ($data, $actor) {
            // Serialize UUID retries and period changes without a new locking framework.
            DB::table('ledger_accounts')->orderBy('id')->lockForUpdate()->first();
            $hash = hash('sha256', json_encode($data));
            $existing = DB::table('journal_entries')->where('uuid', $data['uuid'])->first();
            if ($existing) {
                if ((int) $existing->created_by !== $actor || $existing->request_hash !== $hash) {
                    $this->fail('This draft ID is already used by a different journal.');
                }

                return $existing;
            }
            $this->assertOpen($data['entry_date']);
            $lines = $this->validateLines($data['lines'], true);

            return $this->insert($data, $lines, $actor, null, $hash);
        });
    }

    private function insert(array $data, array $lines, ?int $actor, ?string $sourceKey = null, ?string $hash = null): object
    {
        $uuid = $data['uuid'] ?? (string) Str::uuid();
        $posted = $sourceKey !== null;
        $id = DB::table('journal_entries')->insertGetId(['uuid' => $uuid, 'number' => 'JV-'.strtoupper($uuid), 'request_hash' => $hash, 'source_key' => $sourceKey, 'source_type' => $data['source_type'] ?? 'manual', 'source_reference' => $data['source_reference'], 'entry_date' => $data['entry_date'], 'description' => $data['description'], 'status' => $posted ? 'posted' : 'draft', 'created_by' => $actor, 'posted_by' => $posted ? $actor : null, 'posted_at' => $posted ? now() : null, 'reversal_of_id' => $data['reversal_of_id'] ?? null, 'created_at' => now(), 'updated_at' => now()]);
        foreach ($lines as $line) {
            DB::table('journal_lines')->insert([...$line, 'journal_entry_id' => $id]);
        }
        if (! empty($data['evidence_uuid'])) {
            DB::table('journal_entries')->where('id', $id)->update(['evidence_uuid' => $data['evidence_uuid']]);
        }
        DB::table('journal_entries')->where('id', $id)->update(['number' => sprintf('JV-%s-%06d', substr($data['entry_date'], 0, 4), $id)]);

        return DB::table('journal_entries')->where('id', $id)->first();
    }

    public function post(string $uuid, int $actor): object
    {
        return DB::transaction(function () use ($uuid, $actor) {
            $entry = DB::table('journal_entries')->where('uuid', $uuid)->lockForUpdate()->first();
            abort_unless($entry, 404);
            if ($entry->status === 'posted') {
                return $entry;
            }
            if ((int) $entry->created_by === $actor) {
                $this->fail('A different authorized user must review and post this journal.');
            }
            $this->assertOpen($entry->entry_date);
            $this->validateLines(DB::table('journal_lines')->where('journal_entry_id', $entry->id)->get()->map(fn ($l) => (array) $l)->all(), true);
            DB::table('journal_entries')->where('id', $entry->id)->update(['status' => 'posted', 'posted_by' => $actor, 'posted_at' => now(), 'updated_at' => now()]);

            return DB::table('journal_entries')->where('id', $entry->id)->first();
        });
    }

    public function automatic(string $key, string $date, string $reference, string $description, array $lines, ?int $actor, string $type): object
    {
        return DB::transaction(function () use ($key, $date, $reference, $description, $lines, $actor, $type) {
            DB::table('ledger_accounts')->orderBy('id')->lockForUpdate()->first();
            $entry = DB::table('journal_entries')->where('source_key', $key)->first();
            if ($entry) {
                return $entry;
            }
            $this->assertOpen($date);

            return $this->insert(['entry_date' => $date, 'source_reference' => $reference, 'description' => $description, 'source_type' => $type], $this->validateLines($lines), $actor, $key);
        });
    }

    public function reverse(string $uuid, string $date, string $reason, int $actor): object
    {
        return DB::transaction(function () use ($uuid, $date, $reason, $actor) {
            $entry = DB::table('journal_entries')->where('uuid', $uuid)->lockForUpdate()->first();
            abort_unless($entry, 404);
            if ($entry->source_type !== 'manual' || $entry->status !== 'posted') {
                $this->fail('Reverse operational payments in their original module. Only posted manual journals can be reversed here.');
            }
            $lines = DB::table('journal_lines')->where('journal_entry_id', $entry->id)->get()->map(function ($line) {
                $row = (array) $line;
                unset($row['id'], $row['journal_entry_id']);
                [$row['debit'], $row['credit']] = [$row['credit'], $row['debit']];

                return $row;
            })->all();
            $reversal = $this->automatic('reversal:'.$uuid, $date, $entry->number, $reason, $lines, $actor, 'manual_reversal');
            DB::table('journal_entries')->where('id', $reversal->id)->update(['reversal_of_id' => $entry->id]);

            return $reversal;
        });
    }

    public function paymentAccount(Account $account, bool $initialize = false, ?string $date = null, ?int $lastTransactionId = null): int
    {
        $id = DB::table('ledger_accounts')->where('payment_account_id', $account->id)->value('id');
        if ($id) {
            return (int) $id;
        }
        if (! $initialize) {
            $this->fail('Initialize existing payment balances from Accounting before posting.');
        }

        return DB::table('ledger_accounts')->insertGetId(['uuid' => (string) Str::uuid(), 'code' => 'CASH-'.$account->id, 'name' => $account->name.' ('.$account->currency.')', 'type' => 'asset', 'parent_id' => $this->accountId($account->bank_name || str_contains(strtolower($account->account_type), 'bank') ? '1110' : '1100'), 'payment_account_id' => $account->id, 'opening_date' => $date ?? now()->toDateString(), 'opening_amount_native' => $account->current_balance, 'opening_last_transaction_id' => $lastTransactionId ?? ($account->transactions()->max('id') ?? 0), 'is_active' => true, 'created_at' => now(), 'updated_at' => now()]);
    }

    private function ensureDefaultLedgerSetup(?string $requestedCode = null): void
    {
        $requiredCodes = ['1100', '1110', '1200', '2200', '3900'];
        $configuredCodes = DB::table('ledger_accounts')->whereIn('code', $requiredCodes)->count();
        $requestedCodeMissing = $requestedCode !== null
            && ! DB::table('ledger_accounts')->where('code', $requestedCode)->exists();

        if ($configuredCodes !== count($requiredCodes) || ! DB::table('accounting_periods')->exists() || $requestedCodeMissing) {
            app(AccountingSetupSeeder::class)->run();
        }
    }

    public function opening(Account $account, ?string $date = null, ?int $actor = null): void
    {
        DB::transaction(function () use ($account, $date, $actor) {
            if (DB::table('ledger_accounts')->where('payment_account_id', $account->id)->exists()) {
                return;
            }
            $date ??= now()->toDateString();
            $cash = $this->paymentAccount($account, true, $date);
            if (Money::cents($account->current_balance) === 0) {
                return;
            }
            $value = app(ExchangeRateService::class)->convertCurrencyAmountToUsd((float) $account->current_balance, $account->currency);
            $amount = Money::decimal(abs(Money::cents($value)));
            $positive = $value > 0;
            $this->automatic('opening:'.$account->uuid, $date, $account->uuid, 'Payment account opening balance', [['ledger_account_id' => $cash, 'debit' => $positive ? $amount : 0, 'credit' => $positive ? 0 : $amount], ['ledger_account_id' => $this->accountId('3900'), 'credit' => $positive ? $amount : 0, 'debit' => $positive ? 0 : $amount]], $actor ?? auth()->id(), 'opening_balance');
        });
    }

    public function cashTransaction(AccountTransaction $transaction): void
    {
        if ($transaction->status !== 'posted') {
            return;
        }
        if (DB::table('journal_entries')->where('source_key', 'cash:'.$transaction->uuid)->exists()) {
            return;
        }
        $amount = Money::decimal(Money::cents($transaction->amount_usd));
        if (Money::cents($amount) <= 0) {
            $this->fail('A payment must have a positive USD equivalent.');
        }
        $meta = $transaction->metadata ?? [];
        $dimensions = ['project_id' => $meta['project_id'] ?? null];
        $paymentAccount = Account::withTrashed()->lockForUpdate()->findOrFail($transaction->account_id);
        $this->ensureDefaultLedgerSetup();
        $mappedCash = DB::table('ledger_accounts')->where('payment_account_id', $paymentAccount->id)->exists();
        if (! $mappedCash && Money::cents($paymentAccount->current_balance) !== 0) {
            $this->fail('This payment account has a non-zero balance. Its existing balance must be reviewed before its first accounting post.');
        }
        $previousTransactionId = $paymentAccount->transactions()->where('id', '<', $transaction->id)->max('id') ?? 0;
        $cash = $this->paymentAccount($paymentAccount, ! $mappedCash, $transaction->transaction_date->toDateString(), (int) $previousTransactionId);
        $openingDate = DB::table('ledger_accounts')->where('id', $cash)->value('opening_date');
        if ($openingDate && $transaction->transaction_date->toDateString() < $openingDate) {
            $this->fail('Payment date cannot be earlier than the account accounting cutover date.');
        }
        $lines = [];
        $saleContext = null;
        if ($transaction->reversal_of_id) {
            $originalTransaction = AccountTransaction::findOrFail($transaction->reversal_of_id);
            $original = DB::table('journal_entries')->where('source_key', 'cash:'.$originalTransaction->uuid)->first();
            if (! $original) {
                $this->fail('Import the original accounting entry before reversing this historical payment.');
            }
            $lines = DB::table('journal_lines')->where('journal_entry_id', $original->id)->get()->map(function ($line) {
                $row = (array) $line;
                unset($row['id'], $row['journal_entry_id']);
                [$row['debit'], $row['credit']] = [$row['credit'], $row['debit']];

                return $row;
            })->all();
            if ($originalTransaction->reference_type === 'installment_payment') {
                $saleId = (int) ($originalTransaction->metadata['apartment_sale_id'] ?? 0);
                $sale = ApartmentSale::withTrashed()->lockForUpdate()->find($saleId);
                if ($sale?->revenue_journal_id) {
                    // Handover has already consumed the original advance.
                    // Undoing its receipt restores the receivable, not a negative advance.
                    $dimensions = app(SaleRevenueService::class)->dimensions($sale);
                    foreach ($lines as &$line) {
                        $line = [...$line, ...$dimensions];
                        if ((int) $line['ledger_account_id'] === $this->accountId('2200')) {
                            $line['ledger_account_id'] = $this->accountId('1200');
                        }
                    }
                    unset($line);
                }
            }
        } else {
            if ($transaction->reference_type === 'installment_payment') {
                $saleContext = app(SaleRevenueService::class)->paymentContext($transaction);
                $dimensions = $saleContext['dimensions'];
            }
            $offset = match ($transaction->reference_type) {
                'installment_payment' => $saleContext['offset'],
                'rental_payment_receipt', 'rental_payment' => '4300',
                'tax_remittance' => '2500',
                'salary_advance' => '1900',
                'salary_payment' => '5200',
                'expense', 'expense_payment' => isset($meta['expense_ledger_code']) ? $meta['expense_ledger_code'] : '5900',
                'accounting_controlled_payment' => $meta['offset_code'] ?? '1950',
                'purchase_request_payment', 'contractor_contract_payment' => '1800',
                'supplier_invoice_payment' => '2100',
                'municipality_receipt' => '2300',
                default => '1950',
            };
            if ($transaction->reference_type === 'accounting_controlled_payment') {
                $dimensions = $meta['dimensions'] ?? [];
            }
            if (in_array($transaction->reference_type, ['expense', 'expense_payment'])) {
                $dimensions['project_id'] = $meta['project_id'] ?? null;
            }
            if ($transaction->reference_type === 'contractor_contract_payment' && isset($meta['project_contract_id'])) {
                $dimensions['description'] = 'Contract:'.$meta['project_contract_id'];
            }
            $incoming = $transaction->direction === 'in';
            $lines[] = ['ledger_account_id' => $cash, 'debit' => $incoming ? $amount : 0, 'credit' => $incoming ? 0 : $amount, ...$dimensions];
            $lines[] = ['ledger_account_id' => $this->accountId($offset), 'debit' => $incoming ? 0 : $amount, 'credit' => $incoming ? $amount : 0, ...$dimensions];
            if ($transaction->reference_type === 'supplier_invoice_payment') {
                $withheld = Money::cents($meta['tax_withheld_usd'] ?? 0);
                $gross = Money::cents($meta['gross_amount_usd'] ?? Money::decimal(Money::cents($amount) + $withheld));
                if ($withheld < 0 || $gross !== Money::cents($amount) + $withheld) {
                    $this->fail('Supplier gross payment must equal cash paid plus tax withheld.');
                }
                $lines[1]['debit'] = Money::decimal($gross);
                $lines[1]['credit'] = 0;
                if ($withheld > 0) {
                    $lines[] = ['ledger_account_id' => $this->accountId('2500'), 'credit' => Money::decimal($withheld), ...$dimensions];
                }
            }
            if (in_array($transaction->reference_type, ['rental_payment_receipt', 'rental_payment'], true)) {
                $withheld = Money::cents($meta['tax_withheld_usd'] ?? 0);
                $gross = Money::cents($meta['gross_amount_usd'] ?? Money::decimal(Money::cents($amount) + $withheld));
                if ($withheld < 0 || $gross !== Money::cents($amount) + $withheld) {
                    $this->fail('Rental gross receipt must equal company cash received plus tenant tax withheld.');
                }
                $lines[1]['debit'] = 0;
                $lines[1]['credit'] = Money::decimal($gross);
                if ($withheld > 0) {
                    $lines[] = ['ledger_account_id' => $this->accountId('1250'), 'debit' => Money::decimal($withheld)];
                }
            }
            if ($transaction->reference_type === 'salary_payment') {
                $salary = SalaryPayment::where('uuid', $transaction->reference_uuid)->firstOrFail();
                $gross = Money::cents($salary->gross_salary_usd);
                $advance = Money::cents($salary->advance_deducted_usd);
                $tax = Money::cents($salary->tax_deducted_usd);
                $other = $gross - Money::cents($amount) - $advance - $tax;
                if ($other < 0) {
                    $this->fail('Salary deductions do not reconcile to the salary payment.');
                }
                $lines[1]['debit'] = Money::decimal($gross);
                foreach (['1900' => $advance, '2500' => $tax, '2400' => $other] as $code => $value) {
                    if ($value > 0) {
                        $lines[] = ['ledger_account_id' => $this->accountId($code), 'credit' => Money::decimal($value)];
                    }
                }
            }
        }
        $this->automatic('cash:'.$transaction->uuid, $transaction->transaction_date->toDateString(), $transaction->reference_uuid ?: $transaction->uuid, $transaction->description ?: $transaction->reference_type, $lines, $transaction->created_by_user_id, $transaction->reference_type);
        if ($saleContext) {
            app(SaleRevenueService::class)->settleBackdatedReceipt($transaction, $saleContext);
        }
    }

    public function report(string $from, string $to, ?int $project = null): array
    {
        $base = DB::table('journal_lines as l')->join('journal_entries as j', 'j.id', '=', 'l.journal_entry_id')->join('ledger_accounts as a', 'a.id', '=', 'l.ledger_account_id')->where('j.status', 'posted')->where('j.entry_date', '<=', $to)->when($project, fn ($q) => $q->where('l.project_id', $project));
        $totals = (clone $base)->selectRaw('a.id, a.code, a.name, a.type, a.parent_id, a.payment_account_id, SUM(l.debit) as debit, SUM(l.credit) as credit')->groupBy('a.id', 'a.code', 'a.name', 'a.type', 'a.parent_id', 'a.payment_account_id')->orderBy('a.code')->get();
        $period = (clone $base)->where('j.entry_date', '>=', $from)->where('j.source_type', '!=', 'fiscal_close')->selectRaw('a.type, SUM(l.debit) as debit, SUM(l.credit) as credit')->groupBy('a.type')->get();
        $balances = ['asset' => 0, 'liability' => 0, 'equity' => 0, 'revenue' => 0, 'expense' => 0];
        $trial = $totals->map(function ($row) use (&$balances) {
            $net = Money::cents($row->debit) - Money::cents($row->credit);
            $balances[$row->type] += in_array($row->type, ['asset', 'expense']) ? $net : -$net;

            return [...(array) $row, 'balance' => Money::decimal(in_array($row->type, ['asset', 'expense']) ? $net : -$net), 'debit_balance' => Money::decimal(max(0, $net)), 'credit_balance' => Money::decimal(max(0, -$net))];
        });
        $revenue = $expense = 0;
        foreach ($period as $row) {
            if ($row->type === 'revenue') {
                $revenue += Money::cents($row->credit) - Money::cents($row->debit);
            }
            if ($row->type === 'expense') {
                $expense += Money::cents($row->debit) - Money::cents($row->credit);
            }
        }
        $cashflow = 0;
        foreach ((clone $base)->whereNotNull('a.payment_account_id')->where('j.entry_date', '>=', $from)->where('j.source_type', '!=', 'opening_balance')->select('l.debit', 'l.credit')->get() as $row) {
            $cashflow += Money::cents($row->debit) - Money::cents($row->credit);
        }
        $summary = ['assets' => Money::decimal($balances['asset']), 'liabilities' => Money::decimal($balances['liability']), 'equity' => Money::decimal($balances['equity']), 'retained_profit' => Money::decimal($balances['revenue'] - $balances['expense']), 'revenue' => Money::decimal($revenue), 'expenses' => Money::decimal($expense), 'profit' => Money::decimal($revenue - $expense), 'net_cash_movement' => Money::decimal($cashflow), 'balance_sheet_difference' => Money::decimal($balances['asset'] - $balances['liability'] - $balances['equity'] - $balances['revenue'] + $balances['expense'])];

        return ['from' => $from, 'to' => $to, 'currency' => 'USD', 'generated_at' => now()->toISOString(), 'summary' => $summary, 'trial_balance' => $trial, 'ledger' => (clone $base)->select('j.uuid', 'j.number', 'j.entry_date', 'j.description', 'j.source_type', 'j.source_reference', 'a.code', 'a.name', 'l.debit', 'l.credit', 'l.project_id', 'l.township_id', 'l.phase', 'l.building', 'l.cost_category')->where('j.entry_date', '>=', $from)->orderBy('j.entry_date')->orderBy('l.id')->get()];
    }
}
