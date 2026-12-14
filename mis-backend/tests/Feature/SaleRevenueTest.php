<?php

use App\Models\Account;
use App\Models\AccountTransaction;
use App\Models\ApartmentSale;
use App\Models\User;
use App\Services\AccountingService;
use App\Services\AccountLedgerService;
use App\Services\ApartmentSaleFinancialService;
use App\Services\MunicipalityWorkflowService;
use App\Services\SaleRevenueService;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Illuminate\Validation\ValidationException;
use Laravel\Sanctum\Sanctum;
use Spatie\Permission\Models\Permission;

beforeEach(function () {
    require base_path('tests/Fixtures/accounting-schema.php');
    $this->actor = User::create(['uuid' => Str::uuid(), 'name' => 'QA Finance', 'email' => 'finance@example.test', 'password' => bcrypt('test-only'), 'status' => 'active']);
    $this->ledger = app(AccountingService::class);
    $this->revenue = app(SaleRevenueService::class);
    $this->bank = DB::transaction(fn () => Account::create(['uuid' => Str::uuid(), 'name' => 'QA Bank', 'account_type' => 'bank', 'bank_name' => 'Bank', 'currency' => 'USD', 'opening_balance' => '1000.00', 'current_balance' => '1000.00', 'status' => 'active']));
    $project = DB::table('projects')->insertGetId(['name' => 'QA Project']);
    $apartment = DB::table('apartments')->insertGetId(['project_id' => $project, 'apartment_code' => 'APT-QA', 'status' => 'reserved']);
    $customer = DB::table('customers')->insertGetId(['uuid' => Str::uuid(), 'name' => 'QA Buyer']);
    $this->sale = ApartmentSale::create(['uuid' => Str::uuid(), 'sale_id' => 'SAL-QA', 'apartment_id' => $apartment, 'customer_id' => $customer, 'sale_kind' => 'primary', 'total_price' => '1000.00', 'net_price' => '1000.00', 'payment_type' => 'installment', 'status' => 'approved', 'approved_at' => now()]);
    $this->sale->installments()->create(['uuid' => Str::uuid(), 'amount' => 850, 'paid_amount' => 0, 'installment_no' => 1, 'status' => 'pending']);
});

function saleQaPay(object $test, float $amount, ?string $date = null): AccountTransaction
{
    return DB::transaction(function () use ($test, $amount, $date) {
        $posting = app(AccountLedgerService::class)->postModuleTransaction($test->bank->id, $amount, 'USD', 'in', 'sales', 'installment_payment', (string) Str::uuid(), 'Customer receipt', transactionDate: $date ?? now()->toDateString(), actorId: $test->actor->id, metadata: ['apartment_sale_id' => $test->sale->id]);
        $test->sale->installments()->increment('paid_amount', $amount);

        return $posting['transaction'];
    });
}

function saleQaHandover(object $test): void
{
    DB::transaction(function () use ($test) {
        $sale = $test->sale->fresh();
        $sale->update(['key_handover_status' => 'handed_over', 'key_handover_at' => now()]);
        $test->revenue->recognize($sale, $test->actor->id);
    });
}

test('collections are advances until handover recognizes only company revenue', function () {
    saleQaPay($this, 200);
    expect($this->ledger->report(now()->startOfYear()->toDateString(), now()->toDateString())['summary']['revenue'])->toBe('0.00');
    saleQaHandover($this);
    expect($this->sale->fresh()->recognized_company_revenue)->toBe('850.00');
    expect($this->revenue->receivable($this->sale))->toBe(65000);
    expect($this->bank->fresh()->current_balance)->toBe('1200.00');
    $report = $this->ledger->report(now()->startOfYear()->toDateString(), now()->toDateString());
    expect($report['summary']['revenue'])->toBe('850.00');
    expect($report['summary']['balance_sheet_difference'])->toBe('0.00');
    $advance = collect($report['trial_balance'])->firstWhere('code', '2200');
    expect($advance['balance'])->toBe('0.00');
});

test('handover retry and later collection do not recognize revenue twice', function () {
    saleQaPay($this, 200);
    saleQaHandover($this);
    $this->revenue->recognize($this->sale->fresh(), $this->actor->id);
    $transaction = saleQaPay($this, 150);
    $this->ledger->cashTransaction($transaction);
    expect(DB::table('journal_entries')->where('source_type', 'sale_key_handover')->count())->toBe(1);
    expect($this->revenue->receivable($this->sale))->toBe(50000);
    expect($this->bank->fresh()->current_balance)->toBe('1350.00');
    expect($this->ledger->report(now()->startOfYear()->toDateString(), now()->toDateString())['summary']['revenue'])->toBe('850.00');
});

test('backdated offline receipt applies advances to receivables exactly once', function () {
    $today = now()->toDateString();
    DB::table('ledger_accounts')->where('payment_account_id', $this->bank->id)->update(['opening_date' => now()->subDay()->toDateString()]);
    $this->travel(-1)->days();
    saleQaPay($this, 200);
    $this->travelBack();
    saleQaHandover($this);
    $receipt = saleQaPay($this, 100, now()->subDay()->toDateString());
    $this->ledger->cashTransaction($receipt);
    expect($this->revenue->receivable($this->sale))->toBe(55000);
    expect(DB::table('journal_entries')->where('source_type', 'sale_advance_settlement')->count())->toBe(1);
    $trial = $this->ledger->report($today, $today)['trial_balance'];
    expect(collect($trial)->firstWhere('code', '2200')['balance'])->toBe('0.00');
});

test('closed period atomically rolls back handover and rejects later payments', function () {
    saleQaPay($this, 200);
    DB::table('accounting_periods')->update(['status' => 'closed']);
    expect(fn () => saleQaHandover($this))->toThrow(ValidationException::class);
    expect($this->sale->fresh()->key_handover_status)->toBe('not_handed_over');
    expect($this->sale->fresh()->revenue_journal_id)->toBeNull();
    expect(fn () => saleQaPay($this, 100))->toThrow(ValidationException::class);
    expect($this->bank->fresh()->current_balance)->toBe('1200.00');
});

test('handed over sale value and identity cannot be edited or deleted', function () {
    saleQaPay($this, 200);
    saleQaHandover($this);
    expect(fn () => $this->sale->fresh()->update(['net_price' => 2000]))->toThrow(ValidationException::class);
    expect(fn () => $this->sale->fresh()->update(['status' => 'closed']))->toThrow(ValidationException::class);
    expect(fn () => $this->sale->fresh()->delete())->toThrow(ValidationException::class);
    expect(fn () => app(ApartmentSaleFinancialService::class)->recalculateForSale($this->sale->fresh(), ['discount_or_contractor_deduction' => 50]))->toThrow(ValidationException::class);
});

test('resale is flagged for accountant review instead of recognizing another owners sale price', function () {
    $this->sale->update(['sale_kind' => 'resale']);
    saleQaPay($this, 200);
    expect(fn () => saleQaHandover($this))->toThrow(ValidationException::class);
    expect($this->sale->fresh()->revenue_journal_id)->toBeNull();
    expect($this->revenue->status($this->sale->fresh())['revenue_recognition_status'])->toBe('accountant_review');
    expect($this->ledger->report(now()->startOfYear()->toDateString(), now()->toDateString())['summary']['revenue'])->toBe('0.00');
});

test('unposted historical receipts and customer overpayments are rejected', function () {
    $this->sale->installments()->update(['paid_amount' => 200]);
    expect(fn () => saleQaHandover($this))->toThrow(ValidationException::class);
    $this->sale->installments()->update(['paid_amount' => 0]);
    saleQaPay($this, 200);
    saleQaHandover($this);
    expect(fn () => saleQaPay($this, 651))->toThrow(ValidationException::class);
    expect($this->bank->fresh()->current_balance)->toBe('1200.00');
});

test('customer municipality receipt settles only the memo balance and is retry safe', function () {
    saleQaPay($this, 200);
    saleQaHandover($this);
    $input = ['uuid' => (string) Str::uuid(), 'amount' => 150, 'payment_date' => now()->toDateString(), 'receipt_no' => 'GOV-QA-001', 'payment_method' => 'cash'];
    $service = app(MunicipalityWorkflowService::class);
    $first = $service->recordReceipt($this->sale, $input, $this->actor->id);
    $second = $service->recordReceipt($this->sale, $input, $this->actor->id);
    expect($first['receipt']->id)->toBe($second['receipt']->id);
    expect($first['receipt']->payment_source)->toBe('customer_direct');
    expect($first['receipt']->account_id)->toBeNull();
    expect($first['financial']->remaining_municipality)->toBe('0.00');
    expect($this->bank->fresh()->current_balance)->toBe('1200.00');
    expect(AccountTransaction::count())->toBe(1);
    expect($this->revenue->receivable($this->sale))->toBe(65000);
    expect($this->sale->fresh()->actual_net_revenue)->toBe('190.00'); // Existing 1% brokerage deduction only.
    $report = $this->ledger->report(now()->startOfYear()->toDateString(), now()->toDateString());
    expect($report['summary']['expenses'])->toBe('0.00');
    expect($report['summary']['revenue'])->toBe('850.00');
    $input['amount'] = 149;
    expect(fn () => $service->recordReceipt($this->sale, $input, $this->actor->id))->toThrow(ValidationException::class);
});

test('official receipt is required and company funded or duplicate receipts are rejected', function () {
    $service = app(MunicipalityWorkflowService::class);
    expect(fn () => $service->recordReceipt($this->sale, ['amount' => 10], $this->actor->id))->toThrow(ValidationException::class);
    $input = ['amount' => 10, 'receipt_no' => 'GOV-QA-002', 'account_id' => $this->bank->id];
    expect(fn () => $service->recordReceipt($this->sale, $input, $this->actor->id))->toThrow(ValidationException::class);
    unset($input['account_id']);
    $service->recordReceipt($this->sale, $input, $this->actor->id);
    expect(fn () => $service->recordReceipt($this->sale, $input, $this->actor->id))->toThrow(ValidationException::class);
    expect(fn () => app(ApartmentSaleFinancialService::class)->recalculateForSale($this->sale, ['delivered_to_municipality' => 150]))->toThrow(ValidationException::class);
    expect($this->bank->fresh()->current_balance)->toBe('1000.00');
});

test('reversing a pre handover receipt after recognition restores the receivable not a negative advance', function () {
    $original = saleQaPay($this, 200);
    saleQaHandover($this);
    DB::transaction(function () use ($original) {
        $attributes = $original->getAttributes();
        unset($attributes['id'], $attributes['created_at'], $attributes['updated_at']);
        $reversal = AccountTransaction::create([...$attributes, 'uuid' => (string) Str::uuid(),
            'direction' => 'out', 'reference_type' => 'installment_payment_reversal', 'reversal_of_id' => $original->id,
            'transaction_date' => now()]);
        $this->bank->decrement('current_balance', 200);
        $this->ledger->cashTransaction($reversal);
    });
    expect($this->revenue->receivable($this->sale))->toBe(85000);
    $report = $this->ledger->report(now()->startOfYear()->toDateString(), now()->toDateString());
    expect(collect($report['trial_balance'])->firstWhere('code', '2200')['balance'])->toBe('0.00');
    expect($report['summary']['revenue'])->toBe('850.00');
    expect($report['summary']['balance_sheet_difference'])->toBe('0.00');
});

test('a fully collected company share is recognized once with no receivable', function () {
    saleQaPay($this, 850);
    saleQaHandover($this);
    expect($this->revenue->receivable($this->sale))->toBe(0);
    expect($this->sale->fresh()->recognized_company_revenue)->toBe('850.00');
    expect(DB::table('journal_lines')->where('journal_entry_id', $this->sale->fresh()->revenue_journal_id)->count())->toBe(2);
});

test('pending approval cannot recognize revenue even if a handover field was supplied', function () {
    $this->sale->update(['status' => 'pending']);
    expect(fn () => saleQaHandover($this))->toThrow(ValidationException::class);
    expect($this->sale->fresh()->revenue_journal_id)->toBeNull();
    expect($this->sale->fresh()->key_handover_status)->toBe('not_handed_over');
});

test('ordinary offline create retry cannot rewrite an existing sale or bypass handover', function () {
    $this->actor->givePermissionTo(Permission::findOrCreate('sales.create', 'web'));
    Sanctum::actingAs($this->actor);
    $this->postJson('/api/sync/push', ['idempotency_key' => (string) Str::uuid(), 'entity' => 'apartment_sales',
        'uuid' => $this->sale->uuid, 'action' => 'create', 'payload' => [
            'apartment_id' => $this->sale->apartment_id, 'customer_id' => $this->sale->customer_id,
            'sale_date' => now()->toDateString(), 'total_price' => 5000, 'payment_type' => 'full',
            'status' => 'completed', 'key_handover_status' => 'handed_over', 'deed_status' => 'issued',
        ]])->assertOk();
    expect($this->sale->fresh()->total_price)->toBe('1000.00');
    expect($this->sale->fresh()->key_handover_status)->toBe('not_handed_over');
    expect($this->sale->fresh()->deed_status)->toBe('not_issued');
    expect($this->sale->fresh()->revenue_journal_id)->toBeNull();
});

test('a status label alone cannot replace administrator approval', function () {
    $this->sale->update(['approved_at' => null]);
    expect(fn () => saleQaPay($this, 200))->toThrow(ValidationException::class);
    expect(fn () => saleQaHandover($this))->toThrow(ValidationException::class);
    expect($this->bank->fresh()->current_balance)->toBe('1000.00');
    expect($this->sale->fresh()->revenue_journal_id)->toBeNull();
});
