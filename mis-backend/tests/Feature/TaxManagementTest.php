<?php

use App\Models\Account;
use App\Models\ApartmentSale;
use App\Models\User;
use App\Services\TaxCalculationService;
use App\Services\TaxManagementService;
use App\Services\SaleRevenueService;
use App\Services\AccountingService;
use App\Services\AccountLedgerService;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;

beforeEach(function (): void {
    require base_path('tests/Fixtures/accounting-schema.php');

    $this->actor = User::create([
        'uuid' => (string) Str::uuid(), 'name' => 'Tax QA', 'email' => 'tax-qa@example.test',
        'password' => bcrypt('test-only'), 'status' => 'active',
    ]);

    DB::table('exchange_rates')->insert([
        'uuid' => (string) Str::uuid(), 'base_currency' => 'USD', 'quote_currency' => 'AFN', 'rate' => 64,
        'source' => 'manual', 'effective_date' => '2026-01-01', 'is_active' => true,
        'created_at' => now(), 'updated_at' => now(),
    ]);
});

function activateQaTaxRules(object $test): void
{
    $rules = app(TaxCalculationService::class)->defaultRules();
    app(TaxManagementService::class)->saveSettings($rules, '2026-01-01', true, $test->actor->id);
}

it('restores the rental withholding credit account during accounting setup', function (): void {
    DB::table('ledger_accounts')->where('code', '1250')->delete();

    app(\Database\Seeders\AccountingSetupSeeder::class)->run();
    app(\Database\Seeders\AccountingSetupSeeder::class)->run();

    $accounts = DB::table('ledger_accounts')->where('code', '1250')->get();
    expect($accounts)->toHaveCount(1)
        ->and($accounts->first()->type)->toBe('asset')
        ->and((bool) $accounts->first()->is_active)->toBeTrue();
});

it('previews the annual tax on sales while counting rent as income without posting tax', function (): void {
    $taxes = app(TaxManagementService::class);
    expect($taxes->profitTaxPreview('2026-12-13')['status'])->toBe('rules_inactive');
    activateQaTaxRules($this);
    DB::table('exchange_rates')->update(['rate' => 66.5]);
    $ledger = app(AccountingService::class);
    $ledger->automatic('qa:profit', '2026-12-12', 'QA', 'Annual preview fixture', [
        ['ledger_account_id' => $ledger->accountId('1200'), 'debit' => '8144.44'],
        ['ledger_account_id' => $ledger->accountId('5200'), 'debit' => '655.56'],
        ['ledger_account_id' => $ledger->accountId('4100'), 'credit' => '8500.00'],
        ['ledger_account_id' => $ledger->accountId('4300'), 'credit' => '300.00'],
    ], $this->actor->id, 'qa');

    $preview = $taxes->profitTaxPreview('2026-12-13');
    expect($preview['income_usd'])->toBe(8800.0)
        ->and($preview['sales_usd'])->toBe(8500.0)
        ->and($preview['expenses_usd'])->toBe(655.56)
        ->and($preview['profit_before_usd'])->toBe(8144.44)
        ->and($preview['estimated_tax_usd'])->toBe(850.0)
        ->and(round($preview['profit_before_usd'] - $preview['estimated_tax_usd'], 2))->toBe(7294.44)
        ->and(DB::table('tax_assessments')->count())->toBe(0)
        ->and(DB::table('journal_entries')->count())->toBe(1);
});

it('requires closed periods before year-end tax, but exposes that its journal cannot post into a closed year', function (): void {
    $this->travelTo(now()->setDate(2027, 1, 2));
    activateQaTaxRules($this);
    $taxes = app(TaxManagementService::class);
    $ledger = app(AccountingService::class);
    $ledger->accountId('1200');
    DB::table('accounting_periods')->update(['start_date' => '2026-01-01', 'end_date' => '2026-12-31', 'status' => 'open']);
    $ledger->automatic('qa:year', '2026-12-01', 'QA', 'FY 2026 test sale', [
        ['ledger_account_id' => $ledger->accountId('1200'), 'debit' => '1000.00'],
        ['ledger_account_id' => $ledger->accountId('4100'), 'credit' => '1000.00'],
    ], $this->actor->id, 'qa');

    $assess = fn (float $loss) => $taxes->assessProfitTax(2026, $loss, $this->actor->id, 'USD');
    expect(fn () => $assess(0))->toThrow(\Illuminate\Validation\ValidationException::class, 'Close every accounting period');
    DB::table('accounting_periods')->update(['status' => 'closed']);
    expect(fn () => $assess(0))->toThrow(\Illuminate\Validation\ValidationException::class, 'transaction date must belong to an open accounting period.')
        ->and(DB::table('tax_assessments')->where('tax_type', 'profit_tax')->count())->toBe(0)
        ->and(DB::table('journal_entries')->where('source_type', 'profit_tax')->count())->toBe(0);
});

it('posts business receipts tax as a balanced journal and remits it once', function (string $amountField, float $amount): void {
    $this->travelTo(now()->setDate(2026, 12, 13));
    $sale = new ApartmentSale(['uuid' => (string) Str::uuid(), 'sale_id' => 'SAL-TAX-QA']);
    $taxes = app(TaxManagementService::class);

    expect($taxes->rulesForDate('2026-12-01'))->toBeNull();
    activateQaTaxRules($this);
    $taxes->recognizeSaleBrt($sale, 1000, '2026-12-01', $this->actor->id);

    $entry = DB::table('journal_entries')->where('source_key', 'tax:brt:'.$sale->uuid)->first();
    expect($entry)->not->toBeNull()
        ->and((float) DB::table('tax_assessments')->where('source_uuid', $sale->uuid)->value('tax_amount_afn'))->toBe(2560.0)
        ->and((float) DB::table('journal_lines')->where('journal_entry_id', $entry->id)->sum('debit'))->toBe(40.0)
        ->and((float) DB::table('journal_lines')->where('journal_entry_id', $entry->id)->sum('credit'))->toBe(40.0);

    $account = Account::create([
        'uuid' => (string) Str::uuid(), 'name' => 'Tax QA Bank', 'account_type' => 'bank', 'bank_name' => 'QA Bank',
        'currency' => 'USD', 'opening_balance' => 0, 'current_balance' => 0, 'status' => 'active',
    ]);
    $funding = app(AccountLedgerService::class)->postModuleTransaction($account->id, 1000, 'USD', 'in', 'qa_funding', 'accounting_controlled_payment', (string) Str::uuid(), 'QA only: owner capital contribution', actorId: $this->actor->id, metadata: ['offset_code' => '3100']);
    app(AccountingService::class)->cashTransaction($funding['transaction']);
    $paymentDate = now()->toDateString();
    $request = [
        'uuid' => (string) Str::uuid(), 'tax_type' => 'brt', 'fiscal_year' => '2026', 'account_id' => $account->id,
        $amountField => $amount, 'payment_date' => $paymentDate, 'document_reference' => 'TAX-RECEIPT-QA',
    ];
    $first = $taxes->remit($request, $this->actor->id);
    $retry = $taxes->remit($request, $this->actor->id);
    $report = $taxes->report('2026-12-01', $paymentDate);

    expect($retry['id'])->toBe($first['id'])
        ->and(DB::table('tax_remittances')->count())->toBe(1)
        ->and((float) $account->fresh()->current_balance)->toBe(960.0)
        ->and($report['totals']['brt']['assessed_afn'])->toBe(2560.0)
        ->and($report['totals']['brt']['remitted_afn'])->toBe(2560.0)
        ->and($report['totals']['brt']['outstanding_afn'])->toBe(0.0)
        ->and($report['summary']['tax_payable_afn'])->toBe(0.0)
        ->and($report['summary']['remitted_usd'])->toBe(40.0)
        ->and($report['summary']['tax_payable_usd'])->toBe(0.0);
})->with([['amount_afn', 2560.0], ['amount_usd', 40.0]]);

it('assesses BRT on the full primary sale amount once', function (bool $activeAtHandover): void {
    $this->travelTo(now()->setDate(2026, 12, 13));
    if ($activeAtHandover) {
        activateQaTaxRules($this);
    }
    $now = now();
    $projectId = DB::table('projects')->insertGetId(['uuid' => (string) Str::uuid(), 'name' => 'QA Tax Project', 'created_at' => $now, 'updated_at' => $now]);
    $townshipId = DB::table('townships')->insertGetId(['project_id' => $projectId, 'name' => 'QA Tax Township']);
    $apartmentId = DB::table('apartments')->insertGetId([
        'project_id' => $projectId, 'township_id' => $townshipId, 'uuid' => (string) Str::uuid(),
        'apartment_code' => 'APT-TAX-QA', 'unit_number' => '1', 'block_number' => 'A', 'area_sqm' => 60,
        'status' => 'sold', 'created_at' => $now, 'updated_at' => $now,
    ]);
    $customerId = DB::table('customers')->insertGetId(['uuid' => (string) Str::uuid(), 'name' => 'QA Tax Buyer', 'created_at' => $now, 'updated_at' => $now]);
    $saleUuid = (string) Str::uuid();
    $saleId = DB::table('apartment_sales')->insertGetId([
        'uuid' => $saleUuid, 'sale_id' => 'SAL-TAX-HANDOVER-QA', 'apartment_id' => $apartmentId, 'customer_id' => $customerId,
        'sale_kind' => 'primary', 'sale_date' => '2026-12-01', 'payment_type' => 'full', 'status' => 'approved',
        'approved_at' => '2026-12-01 09:00:00', 'total_price' => 1000, 'net_price' => 1000, 'discount' => 0,
        'actual_net_revenue' => 0, 'deed_status' => 'not_issued', 'key_handover_status' => 'handed_over',
        'key_handover_at' => '2026-12-01 10:00:00', 'possession_start_date' => '2026-12-01',
        'created_at' => $now, 'updated_at' => $now,
    ]);

    app(SaleRevenueService::class)->recognize(ApartmentSale::findOrFail($saleId), $this->actor->id);

    $taxes = app(TaxManagementService::class);
    if (! $activeAtHandover) {
        $pending = $taxes->missingSaleBrt('2026-12-01', '2026-12-13', $projectId);
        expect($pending)->toHaveCount(1)
            ->and($pending[0]['can_assess'])->toBeFalse();
        activateQaTaxRules($this);
        $taxes->assessMissingSaleBrt($saleId, $this->actor->id);
        expect($taxes->assessMissingSaleBrt($saleId, $this->actor->id)['already_assessed'])->toBeTrue();
    }
    expect($taxes->missingSaleBrt('2026-12-01', '2026-12-13'))->toBeEmpty()
        ->and(DB::table('tax_assessments')->where('tax_type', 'brt')->count())->toBe(1);

    $sale = ApartmentSale::findOrFail($saleId);
    $assessment = DB::table('tax_assessments')->where('tax_type', 'brt')->where('source_uuid', $saleUuid)->first();
    $companyRevenue = DB::table('journal_lines as line')
        ->join('ledger_accounts as account', 'account.id', '=', 'line.ledger_account_id')
        ->where('line.apartment_sale_id', $saleId)->where('account.code', '4100')->sum('line.credit');

    expect((float) $sale->recognized_company_revenue)->toBe(850.0)
        ->and((float) $assessment->taxable_base_usd)->toBe(1000.0)
        ->and((float) $assessment->tax_amount_afn)->toBe(2560.0)
        ->and((float) $companyRevenue)->toBe(850.0);
})->with([true, false]);

it('uses supplier license status and calculates rental and salary withholding', function (): void {
    activateQaTaxRules($this);
    $taxes = app(TaxManagementService::class);
    $licensed = DB::table('vendors')->insertGetId([
        'uuid' => (string) Str::uuid(), 'name' => 'Licensed QA Supplier', 'has_valid_business_license' => true,
        'business_license_expires_at' => '2027-12-31', 'created_at' => now(), 'updated_at' => now(),
    ]);
    $expired = DB::table('vendors')->insertGetId([
        'uuid' => (string) Str::uuid(), 'name' => 'Expired QA Supplier', 'has_valid_business_license' => true,
        'business_license_expires_at' => '2026-11-30', 'created_at' => now(), 'updated_at' => now(),
    ]);

    $createInvoice = function (int $vendorId, string $number, float $amountUsd, string $date = '2026-12-01'): int {
        $now = now();
        $requestId = DB::table('purchase_requests')->insertGetId([
            'uuid' => (string) Str::uuid(), 'request_no' => 'TAX-PR-'.$number, 'request_type' => 'material',
            'vendor_id' => $vendorId, 'status' => 'approved', 'created_at' => $now, 'updated_at' => $now,
        ]);
        $orderId = DB::table('purchase_orders')->insertGetId([
            'uuid' => (string) Str::uuid(), 'request_hash' => hash('sha256', $number), 'number' => 'TAX-PO-'.$number,
            'purchase_request_id' => $requestId, 'vendor_id' => $vendorId, 'order_date' => $date,
            'total_usd' => $amountUsd, 'items' => '[]', 'status' => 'approved', 'document_reference' => $number,
            'created_by' => $this->actor->id, 'created_at' => $now, 'updated_at' => $now,
        ]);

        return DB::table('supplier_invoices')->insertGetId([
            'uuid' => (string) Str::uuid(), 'request_hash' => hash('sha256', 'invoice-'.$number),
            'invoice_number' => 'TAX-INV-'.$number, 'purchase_order_id' => $orderId, 'vendor_id' => $vendorId,
            'invoice_date' => $date, 'due_date' => '2026-12-31', 'amount_usd' => $amountUsd,
            'paid_usd' => 0, 'status' => 'approved', 'document_reference' => $number,
            'created_by' => $this->actor->id, 'created_at' => $now, 'updated_at' => $now,
        ]);
    };

    $licensedBelow = $createInvoice($licensed, 'LICENSED-499K', 7800);
    $licensedCrossing = $createInvoice($licensed, 'LICENSED-CROSS', 100, '2026-12-02');
    $expiredInvoice = $createInvoice($expired, 'EXPIRED', 10000);
    $licensedTax = $taxes->supplierPaymentCalculation($licensed, '2026-12-01', 500, $licensedBelow);
    $licensedCrossingTax = $taxes->supplierPaymentCalculation($licensed, '2026-12-02', 100, $licensedCrossing);
    $expiredTax = $taxes->supplierPaymentCalculation($expired, '2026-12-01', 10000, $expiredInvoice);
    $rentalTax = $taxes->rentalReceiptCalculation('2026-12-01', 1500, 500, true);
    $salaryTax = $taxes->salaryWithholdingCalculation(15000, 'AFN', '2026-12-01');
    $usdSalaryTax = $taxes->salaryWithholdingCalculation(15000, 'USD', '2026-12-01');

    expect($licensedTax['tax_afn'])->toBe(0.0)
        ->and($licensedCrossingTax['year_to_date_afn'])->toBe(505600.0)
        ->and($licensedCrossingTax['tax_afn'])->toBe(128.0)
        ->and($expiredTax['tax_afn'])->toBe(44800.0)
        ->and($rentalTax['tax_afn'])->toBe(9600.0)
        ->and($salaryTax['tax_afn'])->toBe(300.0)
        ->and($usdSalaryTax['tax_afn'])->toBe(180800.0)
        ->and($usdSalaryTax['tax_amount'])->toBe(2825.0);
});
