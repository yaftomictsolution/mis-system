<?php

use App\Models\Account;
use App\Models\ApartmentSale;
use App\Models\Expense;
use App\Models\PurchaseRequest;
use App\Models\StockMovement;
use App\Models\User;
use App\Services\AccountingClientReportsService;
use App\Services\AccountingEvidenceService;
use App\Services\AccountingOperationsService;
use App\Services\AccountingReportingService;
use App\Services\AccountingService;
use App\Services\AccountLedgerService;
use App\Services\InventoryValuationService;
use App\Services\SaleRevenueService;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Storage;
use Illuminate\Support\Str;
use Illuminate\Validation\ValidationException;
use Laravel\Sanctum\Sanctum;

beforeEach(function () {
    require base_path('tests/Fixtures/accounting-schema.php');
    Storage::fake('local');
    $this->maker = User::create(['uuid' => Str::uuid(), 'name' => 'Finance', 'email' => 'finance@example.test', 'password' => bcrypt('test-only'), 'status' => 'active']);
    $this->checker = User::create(['uuid' => Str::uuid(), 'name' => 'Reviewer', 'email' => 'reviewer@example.test', 'password' => bcrypt('test-only'), 'status' => 'active']);
    $this->ledger = app(AccountingService::class);
    $this->operations = app(AccountingOperationsService::class);
    $this->evidence = app(AccountingEvidenceService::class)->upload((string) Str::uuid(), UploadedFile::fake()->create('support.txt', 1, 'text/plain'), $this->maker->id);
    $this->bank = DB::transaction(fn () => Account::create(['uuid' => Str::uuid(), 'name' => 'QA Bank', 'account_type' => 'bank', 'bank_name' => 'Bank', 'currency' => 'USD', 'opening_balance' => 1000, 'current_balance' => 1000, 'status' => 'active']));
    $this->project = DB::table('projects')->insertGetId(['name' => 'QA Project']);
    $apartment = DB::table('apartments')->insertGetId(['project_id' => $this->project, 'apartment_code' => 'APT-TEST', 'area_sqm' => 100, 'status' => 'reserved']);
    $customer = DB::table('customers')->insertGetId(['uuid' => Str::uuid(), 'name' => 'QA Buyer']);
    $this->sale = ApartmentSale::create(['uuid' => Str::uuid(), 'sale_id' => 'SAL-TEST', 'sale_date' => now()->toDateString(), 'user_id' => $this->maker->id, 'apartment_id' => $apartment, 'customer_id' => $customer, 'total_price' => 1000, 'net_price' => 1000, 'status' => 'approved', 'approved_at' => now()]);
    $this->sale->installments()->create(['uuid' => Str::uuid(), 'amount' => 850, 'paid_amount' => 0, 'due_date' => now()->subDays(40)->toDateString()]);
});

function qaOperationData(object $test, string $kind, array $payload): array
{
    return ['uuid' => (string) Str::uuid(), 'kind' => $kind, 'entry_date' => now()->toDateString(), 'reference' => 'QA-'.Str::random(8), 'description' => 'QA approved '.$kind, 'evidence_uuid' => $test->evidence->uuid, 'payload' => $payload];
}

function qaOperation(object $test, string $kind, array $payload): object
{
    $row = $test->operations->draft(qaOperationData($test, $kind, $payload), $test->maker->id);
    $test->operations->approve($row->uuid, $test->checker->id);

    return $test->operations->post($row->uuid, $test->maker->id);
}

function qaOperationReceipt(object $test, float $amount): void
{
    DB::transaction(function () use ($test, $amount) {
        $installment = $test->sale->installments()->first();
        app(AccountLedgerService::class)->postModuleTransaction($test->bank->id, $amount, 'USD', 'in', 'sales', 'installment_payment', (string) Str::uuid(), 'QA Receipt', transactionDate: now()->toDateString(), actorId: $test->maker->id, metadata: ['apartment_sale_id' => $test->sale->id, 'installment_id' => $installment->id]);
        $installment->increment('paid_amount', $amount);
    });
}

function qaOperationHandover(object $test): void
{
    DB::transaction(function () use ($test) {
        $sale = $test->sale->fresh();
        $sale->update(['key_handover_status' => 'handed_over', 'key_handover_at' => now()]);
        app(SaleRevenueService::class)->recognize($sale, $test->maker->id);
    });
}

test('request requires another reviewer and retries never post twice', function () {
    $data = qaOperationData($this, 'project_cost', ['project_id' => $this->project, 'amount_usd' => 200]);
    $row = $this->operations->draft($data, $this->maker->id);
    expect($this->operations->draft($data, $this->maker->id)->id)->toBe($row->id);
    expect(fn () => $this->operations->post($row->uuid, $this->maker->id))->toThrow(ValidationException::class);
    expect(fn () => $this->operations->approve($row->uuid, $this->maker->id))->toThrow(ValidationException::class);
    $this->operations->approve($row->uuid, $this->checker->id);
    $this->operations->post($row->uuid, $this->maker->id);
    $this->operations->post($row->uuid, $this->maker->id);
    expect($this->operations->balance('1500', ['project_id' => $this->project]))->toBe(20000);
    expect(DB::table('journal_entries')->where('source_type', 'project_cost')->count())->toBe(1);
});

test('project costs finalize an apartment and handover recognizes cost of sales once', function () {
    $cost = qaOperation($this, 'project_cost', ['project_id' => $this->project, 'amount_usd' => 200, 'cost_category' => 'design']);
    qaOperation($this, 'apartment_cost', ['project_id' => $this->project, 'apartment_id' => $this->sale->apartment_id, 'amount_usd' => 200]);
    qaOperationReceipt($this, 200);
    qaOperationHandover($this);
    app(SaleRevenueService::class)->recognize($this->sale->fresh(), $this->maker->id);
    $report = $this->ledger->report(now()->startOfYear()->toDateString(), now()->toDateString());
    expect($report['summary']['profit'])->toBe('650.00')->and($report['summary']['balance_sheet_difference'])->toBe('0.00');
    expect(DB::table('journal_entries')->where('source_type', 'sale_cost')->count())->toBe(1);
    qaOperation($this, 'project_cost_payment', ['source_operation_id' => $cost->id, 'account_id' => $this->bank->id, 'amount_usd' => 100]);
    expect($this->bank->fresh()->current_balance)->toBe('1100.00');
    $ceo = app(AccountingReportingService::class)->ceo(now()->startOfYear()->toDateString(), now()->toDateString());
    expect($ceo['project_costs'])->toBe('200.00');
});

test('finalizing cost after handover posts cost of sales once without moving cash', function () {
    qaOperation($this, 'project_cost', ['project_id' => $this->project, 'amount_usd' => 200]);
    qaOperationReceipt($this, 200);
    qaOperationHandover($this);
    expect(app(AccountingReportingService::class)->ceo(now()->startOfYear()->toDateString(), now()->toDateString())['uncosted_sales'])->toBe(1);

    $cost = qaOperation($this, 'apartment_cost', ['project_id' => $this->project, 'apartment_id' => $this->sale->apartment_id, 'amount_usd' => 200]);
    $this->operations->post($cost->uuid, $this->maker->id);
    app(SaleRevenueService::class)->recognize($this->sale->fresh(), $this->maker->id);

    $entry = DB::table('journal_entries')->where('source_key', 'sale-cost:'.$this->sale->uuid)->first();
    expect($entry)->not->toBeNull();
    expect($entry->evidence_uuid)->toBe($this->evidence->uuid);
    expect(DB::table('journal_entries')->where('source_type', 'sale_cost')->count())->toBe(1);
    expect($this->operations->balance('1500', ['project_id' => $this->project]))->toBe(0);
    expect($this->operations->balance('1600', ['apartment_id' => $this->sale->apartment_id]))->toBe(0);
    expect($this->operations->balance('5100', ['apartment_sale_id' => $this->sale->id]))->toBe(20000);
    expect($this->bank->fresh()->current_balance)->toBe('1200.00');
    $report = $this->ledger->report(now()->startOfYear()->toDateString(), now()->toDateString());
    expect($report['summary']['profit'])->toBe('650.00')->and($report['summary']['balance_sheet_difference'])->toBe('0.00');
    expect(app(AccountingReportingService::class)->ceo(now()->startOfYear()->toDateString(), now()->toDateString())['uncosted_sales'])->toBe(0);
});

test('late cost uses the approved open date and leaves closed earnings untouched', function () {
    qaOperation($this, 'project_cost', ['project_id' => $this->project, 'amount_usd' => 200]);
    qaOperationReceipt($this, 200);
    qaOperationHandover($this);
    $handoverDate = now()->toDateString();
    $period = DB::table('accounting_periods')->first();
    DB::table('accounting_periods')->where('id', $period->id)->update(['end_date' => $handoverDate]);
    qaOperation($this, 'fiscal_close', ['period_id' => $period->id]);
    $closedEntries = DB::table('journal_entries')->orderBy('id')->get()->toJson();
    $retained = $this->operations->balance('3200', []);
    $this->travel(1)->days();
    try {
        DB::table('accounting_periods')->insert(['uuid' => Str::uuid(), 'name' => 'Next open period', 'start_date' => now()->toDateString(), 'end_date' => now()->addYear()->toDateString(), 'status' => 'open']);
        $cost = qaOperation($this, 'apartment_cost', ['project_id' => $this->project, 'apartment_id' => $this->sale->apartment_id, 'amount_usd' => 200]);
        $this->operations->post($cost->uuid, $this->maker->id);
        $entry = DB::table('journal_entries')->where('source_key', 'sale-cost:'.$this->sale->uuid)->first();
        expect($entry?->entry_date)->toBe(now()->toDateString());
        expect(DB::table('journal_entries')->whereDate('entry_date', '<=', $handoverDate)->orderBy('id')->get()->toJson())->toBe($closedEntries);
        expect($this->operations->balance('3200', []))->toBe($retained);
        $report = $this->ledger->report(now()->toDateString(), now()->toDateString());
        expect($report['summary']['expenses'])->toBe('200.00')->and($report['summary']['balance_sheet_difference'])->toBe('0.00');
    } finally {
        $this->travelBack();
    }
});

test('late cost cannot bypass available project costs or a newly locked period', function () {
    qaOperationHandover($this);
    expect(fn () => qaOperation($this, 'apartment_cost', ['project_id' => $this->project, 'apartment_id' => $this->sale->apartment_id, 'amount_usd' => 200]))->toThrow(ValidationException::class);
    expect((bool) $this->sale->fresh()->apartment->cost_finalized)->toBeFalse();
    expect(DB::table('journal_entries')->where('source_type', 'sale_cost')->count())->toBe(0);
    qaOperation($this, 'project_cost', ['project_id' => $this->project, 'amount_usd' => 200]);
    $request = $this->operations->draft(qaOperationData($this, 'apartment_cost', ['project_id' => $this->project, 'apartment_id' => $this->sale->apartment_id, 'amount_usd' => 200]), $this->maker->id);
    $this->operations->approve($request->uuid, $this->checker->id);
    DB::table('accounting_periods')->update(['status' => 'closed']);
    expect(fn () => $this->operations->post($request->uuid, $this->maker->id))->toThrow(ValidationException::class);
    expect((bool) $this->sale->fresh()->apartment->cost_finalized)->toBeFalse();
    expect(DB::table('journal_entries')->where('source_type', 'sale_cost')->count())->toBe(0);
    expect($this->operations->balance('1500', ['project_id' => $this->project]))->toBe(20000);
});

test('a failed cost of sales posting rolls back the allocation and finalized flag', function () {
    qaOperation($this, 'project_cost', ['project_id' => $this->project, 'amount_usd' => 200]);
    qaOperationHandover($this);
    $request = $this->operations->draft(qaOperationData($this, 'apartment_cost', ['project_id' => $this->project, 'apartment_id' => $this->sale->apartment_id, 'amount_usd' => 200]), $this->maker->id);
    $this->operations->approve($request->uuid, $this->checker->id);
    DB::table('ledger_accounts')->where('code', '5100')->update(['is_active' => false]);
    expect(fn () => $this->operations->post($request->uuid, $this->maker->id))->toThrow(ValidationException::class);
    expect((bool) $this->sale->fresh()->apartment->cost_finalized)->toBeFalse();
    expect(DB::table('accounting_operations')->where('id', $request->id)->value('status'))->toBe('approved');
    expect(DB::table('journal_entries')->where('source_type', 'apartment_cost')->count())->toBe(0);
    expect($this->operations->balance('1500', ['project_id' => $this->project]))->toBe(20000);
    expect($this->operations->balance('1600', ['apartment_id' => $this->sale->apartment_id]))->toBe(0);
});

test('a backdated cost request never recognizes cost before the handover date', function () {
    qaOperation($this, 'project_cost', ['project_id' => $this->project, 'amount_usd' => 200]);
    $request = $this->operations->draft(qaOperationData($this, 'apartment_cost', ['project_id' => $this->project, 'apartment_id' => $this->sale->apartment_id, 'amount_usd' => 200]), $this->maker->id);
    $this->operations->approve($request->uuid, $this->checker->id);
    $this->travel(1)->days();
    try {
        qaOperationHandover($this);
        $this->operations->post($request->uuid, $this->maker->id);
        expect(DB::table('journal_entries')->where('source_key', 'sale-cost:'.$this->sale->uuid)->value('entry_date'))->toBe(now()->toDateString());
        expect($this->operations->balance('5100', ['apartment_sale_id' => $this->sale->id]))->toBe(20000);
    } finally {
        $this->travelBack();
    }
});

test('cancellation reverses a late finalized cost back to completed apartments', function () {
    qaOperation($this, 'project_cost', ['project_id' => $this->project, 'amount_usd' => 200]);
    qaOperationReceipt($this, 200);
    qaOperationHandover($this);
    qaOperation($this, 'apartment_cost', ['project_id' => $this->project, 'apartment_id' => $this->sale->apartment_id, 'amount_usd' => 200]);
    qaOperation($this, 'sale_cancellation', ['apartment_sale_id' => $this->sale->id, 'keys_returned' => true]);
    expect($this->operations->balance('5100', ['apartment_sale_id' => $this->sale->id]))->toBe(0);
    expect($this->operations->balance('1600', ['apartment_id' => $this->sale->apartment_id]))->toBe(20000);
    expect($this->ledger->report(now()->startOfYear()->toDateString(), now()->toDateString())['summary']['profit'])->toBe('0.00');
});

test('a cancelled handover does not consume an apartment cost finalized later', function () {
    qaOperation($this, 'project_cost', ['project_id' => $this->project, 'amount_usd' => 200]);
    qaOperationReceipt($this, 200);
    qaOperationHandover($this);
    qaOperation($this, 'sale_cancellation', ['apartment_sale_id' => $this->sale->id, 'keys_returned' => true]);
    qaOperation($this, 'apartment_cost', ['project_id' => $this->project, 'apartment_id' => $this->sale->apartment_id, 'amount_usd' => 200]);
    expect(DB::table('journal_entries')->where('source_type', 'sale_cost')->count())->toBe(0);
    expect($this->operations->balance('1600', ['apartment_id' => $this->sale->apartment_id]))->toBe(20000);
});

test('finalizing cost for a resale does not expense the other owners apartment', function () {
    $seller = DB::table('customers')->insertGetId(['uuid' => Str::uuid(), 'name' => 'Original Owner']);
    $this->sale->update(['sale_kind' => 'resale', 'seller_customer_id' => $seller]);
    qaOperation($this, 'resale_terms', ['apartment_sale_id' => $this->sale->id, 'amount_usd' => 50]);
    qaOperationReceipt($this, 200);
    qaOperationHandover($this);
    qaOperation($this, 'project_cost', ['project_id' => $this->project, 'amount_usd' => 200]);
    qaOperation($this, 'apartment_cost', ['project_id' => $this->project, 'apartment_id' => $this->sale->apartment_id, 'amount_usd' => 200]);
    expect(DB::table('journal_entries')->where('source_type', 'sale_cost')->count())->toBe(0);
    expect($this->sale->fresh()->recognized_company_revenue)->toBe('50.00');
});

test('project phase and block reports isolate costs budgets revenue and collection history', function () {
    DB::table('apartments')->where('id', $this->sale->apartment_id)->update(['phase' => 'Phase 2', 'block_name' => 'Block 1', 'building_number' => 'A']);
    qaOperation($this, 'project_cost', ['project_id' => $this->project, 'phase' => 'Phase 2', 'block_name' => 'Block 1', 'building' => 'A', 'cost_category' => 'cement', 'amount_usd' => 200]);
    qaOperation($this, 'project_cost', ['project_id' => $this->project, 'phase' => 'Phase 2', 'block_name' => 'Block 2', 'building' => 'B', 'cost_category' => 'steel', 'amount_usd' => 300]);
    qaOperation($this, 'apartment_cost', ['project_id' => $this->project, 'apartment_id' => $this->sale->apartment_id, 'amount_usd' => 200]);
    qaOperationReceipt($this, 200);
    qaOperationHandover($this);
    $this->maker->givePermissionTo(['accounting.view', 'project_budgets.manage']);
    Sanctum::actingAs($this->maker);
    $budget = ['uuid' => (string) Str::uuid(), 'project_id' => $this->project, 'phase' => 'Phase 2', 'block_name' => 'Block 1', 'building' => 'A', 'cost_category' => 'cement', 'amount_usd' => 500, 'area_sqm' => 100];
    $this->postJson('/api/accounting/budgets', $budget)->assertOk();
    $scope = ['project_id' => $this->project, 'phase' => 'Phase 2', 'block_name' => 'Block 1', 'building' => 'A'];
    $reports = app(AccountingClientReportsService::class)->report(now()->startOfYear()->toDateString(), now()->toDateString(), $scope);
    expect($reports['summary']['total_cost'])->toBe('200.00')->and($reports['summary']['budget_variance'])->toBe('300.00')
        ->and($reports['summary']['revenue'])->toBe('850.00')->and($reports['summary']['gross_profit'])->toBe('650.00')
        ->and($reports['summary']['cash_collected'])->toBe('200.00')->and($reports['summary']['receivable'])->toBe('650.00')
        ->and($reports['summary']['cost_per_sqm'])->toBe('2.00');
    expect($reports['sales'])->toHaveCount(1)->and($reports['sales'][0]['paid'])->toBe('200.00');
    expect(collect($reports['costs'])->firstWhere('category', 'steel')['actual_usd'])->toBe('0.00');
    $this->getJson('/api/accounting/client-reports?'.http_build_query(['from' => now()->startOfYear()->toDateString(), 'to' => now()->toDateString(), ...$scope]))->assertOk()->assertHeader('Cache-Control', 'no-store, private');
});

test('resale recognizes commission only and full cancellation includes seller recoveries', function () {
    $seller = DB::table('customers')->insertGetId(['uuid' => Str::uuid(), 'name' => 'Original Owner']);
    $this->sale->update(['sale_kind' => 'resale', 'seller_customer_id' => $seller]);
    qaOperation($this, 'resale_terms', ['apartment_sale_id' => $this->sale->id, 'amount_usd' => 50]);
    qaOperationReceipt($this, 200);
    qaOperationHandover($this);
    expect($this->sale->fresh()->recognized_company_revenue)->toBe('50.00');
    expect($this->operations->balance('2800', ['apartment_sale_id' => $this->sale->id]))->toBe(-80000);
    qaOperation($this, 'resale_seller_payment', ['apartment_sale_id' => $this->sale->id, 'account_id' => $this->bank->id, 'amount_usd' => 100]);
    qaOperation($this, 'sale_cancellation', ['apartment_sale_id' => $this->sale->id, 'keys_returned' => true]);
    expect($this->operations->balance('2900', ['apartment_sale_id' => $this->sale->id]))->toBe(-20000);
    expect($this->operations->balance('1210', ['apartment_sale_id' => $this->sale->id]))->toBe(10000);
    $refund = qaOperation($this, 'customer_refund', ['apartment_sale_id' => $this->sale->id, 'account_id' => $this->bank->id, 'amount_usd' => 200]);
    $this->operations->post($refund->uuid, $this->maker->id);
    qaOperation($this, 'seller_recovery', ['apartment_sale_id' => $this->sale->id, 'account_id' => $this->bank->id, 'amount_usd' => 100]);
    expect($this->bank->fresh()->current_balance)->toBe('1000.00');
    expect($this->ledger->report(now()->startOfYear()->toDateString(), now()->toDateString())['summary']['profit'])->toBe('0.00');
    expect(DB::table('apartment_sales')->count())->toBe(1)->and(DB::table('installments')->count())->toBe(1);
});

test('before and after handover cancellations refund all company collections without municipality deductions', function () {
    qaOperationReceipt($this, 200);
    qaOperationHandover($this);
    qaOperation($this, 'sale_cancellation', ['apartment_sale_id' => $this->sale->id, 'keys_returned' => true]);
    expect($this->operations->balance('1200', ['apartment_sale_id' => $this->sale->id]))->toBe(0);
    expect($this->operations->balance('2900', ['apartment_sale_id' => $this->sale->id]))->toBe(-20000);
    expect(fn () => qaOperation($this, 'customer_refund', ['apartment_sale_id' => $this->sale->id, 'account_id' => $this->bank->id, 'amount_usd' => 201]))->toThrow(ValidationException::class);
    qaOperation($this, 'customer_refund', ['apartment_sale_id' => $this->sale->id, 'account_id' => $this->bank->id, 'amount_usd' => 200]);
    expect($this->bank->fresh()->current_balance)->toBe('1000.00');
});

test('cancellation blocks issued deeds or missing returned keys', function () {
    qaOperationReceipt($this, 200);
    qaOperationHandover($this);
    expect(fn () => qaOperation($this, 'sale_cancellation', ['apartment_sale_id' => $this->sale->id]))->toThrow(ValidationException::class);
    $this->sale->fresh()->update(['deed_status' => 'issued']);
    expect(fn () => qaOperation($this, 'sale_cancellation', ['apartment_sale_id' => $this->sale->id, 'keys_returned' => true]))->toThrow(ValidationException::class);
    expect($this->sale->fresh()->status)->toBe('approved');
});

test('contractor bills apply advances retain funds and payments reduce payable not cost twice', function () {
    $contract = DB::table('project_contracts')->insertGetId(['project_id' => $this->project, 'contract_number' => 'CT-QA', 'contractor_name' => 'Builder', 'contract_amount' => 1000, 'advance_amount' => 100, 'retention_percent' => 10, 'currency_code' => 'USD', 'status' => 'active']);
    qaOperation($this, 'contractor_advance', ['contract_id' => $contract, 'account_id' => $this->bank->id, 'amount_usd' => 100]);
    expect(fn () => qaOperation($this, 'contractor_advance', ['contract_id' => $contract, 'account_id' => $this->bank->id, 'amount_usd' => 1]))->toThrow(ValidationException::class);
    qaOperation($this, 'contractor_bill', ['contract_id' => $contract, 'amount_usd' => 500]);
    expect($this->operations->balance('2810', ['description' => 'Contract:'.$contract]))->toBe(-5000);
    qaOperation($this, 'contractor_payment', ['contract_id' => $contract, 'account_id' => $this->bank->id, 'amount_usd' => 350]);
    qaOperation($this, 'retention_release', ['contract_id' => $contract, 'amount_usd' => 50]);
    qaOperation($this, 'contractor_payment', ['contract_id' => $contract, 'account_id' => $this->bank->id, 'amount_usd' => 50]);
    expect($this->bank->fresh()->current_balance)->toBe('500.00');
    expect($this->operations->balance('1500', ['project_id' => $this->project]))->toBe(50000);
    expect(DB::table('project_contracts')->where('id', $contract)->value('paid_amount'))->toEqual(500);
    expect(DB::table('project_contract_payments')->where('project_contract_id', $contract)->count())->toBe(3);
    expect(fn () => qaOperation($this, 'contractor_bill', ['contract_id' => $contract, 'amount_usd' => 501]))->toThrow(ValidationException::class);
});

test('materials use weighted average issue cost and original issue value for returns', function () {
    $warehouse = DB::table('warehouses')->insertGetId(['name' => 'QA Warehouse']);
    $material = DB::table('materials')->insertGetId(['name' => 'Cement']);
    DB::table('warehouse_material_stocks')->insert(['warehouse_id' => $warehouse, 'material_id' => $material, 'qty_on_hand' => 10]);
    qaOperation($this, 'opening_inventory', ['warehouse_id' => $warehouse, 'material_id' => $material, 'amount_usd' => 100]);
    $values = ['material_id' => $material, 'warehouse_id' => $warehouse, 'project_id' => $this->project, 'material_request_item_id' => 1, 'movement_date' => now(), 'reference_no' => 'MR-QA'];
    DB::transaction(fn () => StockMovement::create(['uuid' => Str::uuid(), ...$values, 'quantity' => 4, 'movement_type' => 'OUT', 'reference_type' => 'request_issue']));
    app(InventoryValuationService::class)->receive('extra-receipt', $material, $warehouse, 10, 20000, now()->toDateString());
    DB::transaction(fn () => StockMovement::create(['uuid' => Str::uuid(), ...$values, 'quantity' => 2, 'movement_type' => 'RETURN', 'reference_type' => 'request_return']));
    expect($this->operations->balance('1500', ['project_id' => $this->project]))->toBe(2000);
    expect(fn () => DB::transaction(fn () => StockMovement::create(['uuid' => Str::uuid(), ...$values, 'quantity' => 3, 'movement_type' => 'RETURN', 'reference_type' => 'request_return'])))->toThrow(ValidationException::class);
});

test('accounting managers can prepare online and synchronized expenses without bank account creation privileges', function () {
    $this->maker->givePermissionTo('accounting.manage');
    Sanctum::actingAs($this->maker);
    $payload = ['uuid' => (string) Str::uuid(), 'expense_number' => 'EXP-API-QA', 'expense_date' => now()->toDateString(), 'amount' => 25, 'currency_code' => 'USD', 'account_id' => $this->bank->id, 'money_recipient' => 'Office'];
    $this->postJson('/api/expenses', $payload)->assertCreated();
    $this->getJson('/api/expenses')->assertOk()->assertJsonCount(1, 'data');
    $payload['uuid'] = (string) Str::uuid();
    $payload['expense_number'] = 'EXP-SYNC-QA';
    $sync = ['idempotency_key' => (string) Str::uuid(), 'entity' => 'expenses', 'uuid' => $payload['uuid'], 'action' => 'create', 'payload' => $payload];
    $this->postJson('/api/sync/push', $sync)->assertOk();
    $this->postJson('/api/sync/push', $sync)->assertOk();
    expect(Expense::count())->toBe(2)->and($this->bank->fresh()->current_balance)->toBe('1000.00');
    $this->postJson('/api/accounts', [])->assertForbidden();
    $this->maker->syncPermissions(['accounting.view']);
    $this->getJson('/api/expenses')->assertOk();
    $this->postJson('/api/expenses', $payload)->assertForbidden();
    $this->postJson('/api/sync/push', $sync)->assertForbidden();
});

test('expense draft does not deduct cash and changed approved source cannot be paid', function () {
    $expense = Expense::create(['uuid' => Str::uuid(), 'expense_number' => 'EXP-QA', 'expense_date' => now()->toDateString(), 'amount' => 100, 'currency_code' => 'USD', 'account_id' => $this->bank->id, 'money_recipient' => 'Office']);
    app(AccountLedgerService::class)->syncExpensePosting($expense, $this->maker->id);
    expect($this->bank->fresh()->current_balance)->toBe('1000.00');
    $data = qaOperationData($this, 'expense_payment', ['expense_id' => $expense->id, 'expense_account_id' => $this->ledger->accountId('5600')]);
    $request = $this->operations->draft($data, $this->maker->id);
    $this->operations->approve($request->uuid, $this->checker->id);
    $expense->update(['amount' => 200]);
    expect(fn () => $this->operations->post($request->uuid, $this->maker->id))->toThrow(ValidationException::class);
    qaOperation($this, 'expense_payment', ['expense_id' => $expense->id, 'expense_account_id' => $this->ledger->accountId('5600')]);
    expect($this->bank->fresh()->current_balance)->toBe('800.00');
    expect(fn () => $expense->fresh()->delete())->toThrow(ValidationException::class);
    expect(fn () => app(AccountLedgerService::class)->reverseLinkedExpensePosting($expense->fresh()))->toThrow(ValidationException::class);
});

test('the request endpoint cannot bypass period closing permission', function () {
    $this->maker->givePermissionTo('accounting.manage');
    $period = DB::table('accounting_periods')->first();
    DB::table('accounting_periods')->where('id', $period->id)->update(['end_date' => now()->toDateString()]);
    $request = $this->operations->draft(qaOperationData($this, 'fiscal_close', ['period_id' => $period->id]), $this->maker->id);
    $this->operations->approve($request->uuid, $this->checker->id);
    Sanctum::actingAs($this->maker);
    $this->postJson('/api/accounting/operations/'.$request->uuid.'/post')->assertForbidden();
    expect(DB::table('accounting_periods')->where('id', $period->id)->value('status'))->toBe('open');
    $this->maker->givePermissionTo('accounting.close');
    $this->postJson('/api/accounting/operations/'.$request->uuid.'/post')->assertOk();
    expect(DB::table('accounting_periods')->where('id', $period->id)->value('status'))->toBe('closed');
});

test('period earnings transfer preserves range profit and locks new transactions', function () {
    qaOperationReceipt($this, 200);
    qaOperationHandover($this);
    $period = DB::table('accounting_periods')->first();
    DB::table('accounting_periods')->where('id', $period->id)->update(['end_date' => now()->toDateString()]);
    $close = qaOperation($this, 'fiscal_close', ['period_id' => $period->id]);
    $this->operations->post($close->uuid, $this->maker->id);
    $report = $this->ledger->report(now()->startOfYear()->toDateString(), now()->toDateString());
    expect($report['summary']['profit'])->toBe('850.00')->and($report['summary']['retained_profit'])->toBe('0.00')->and($report['summary']['balance_sheet_difference'])->toBe('0.00');
    expect(collect($report['trial_balance'])->firstWhere('code', '3200')['balance'])->toBe('850.00');
    expect(fn () => qaOperation($this, 'project_cost', ['project_id' => $this->project, 'amount_usd' => 20]))->toThrow(ValidationException::class);
});

test('reopening a lock-only period preserves money and records each authorized reopening', function () {
    qaOperationReceipt($this, 850);
    qaOperationHandover($this);
    $period = DB::table('accounting_periods')->first();
    $this->maker->givePermissionTo(['accounting.view', 'accounting.close']);
    Sanctum::actingAs($this->maker);
    $before = $this->ledger->report(now()->startOfYear()->toDateString(), now()->toDateString());
    $journalCount = DB::table('journal_entries')->count();
    $cashCount = DB::table('account_transactions')->count();
    $path = '/api/accounting/periods/'.$period->uuid;
    $this->postJson($path.'/close', ['confirmation' => 'CLOSE PERIOD'])->assertOk();
    $this->getJson('/api/accounting/workspace')->assertOk()->assertJsonPath('data.periods.0.can_reopen', true);
    $this->postJson($path.'/reopen', ['confirmation' => 'REOPEN PERIOD', 'reason' => '  Locked by mistake before transferring earnings.  '])
        ->assertOk()->assertJsonPath('data.status', 'open')
        ->assertJsonPath('data.reopening_history.0.reason', 'Locked by mistake before transferring earnings.')
        ->assertJsonPath('data.reopening_history.0.reopened_by', $this->maker->id)
        ->assertJsonPath('data.reopening_history.0.previous_closed_by', $this->maker->id);
    $this->postJson($path.'/reopen', ['confirmation' => 'REOPEN PERIOD', 'reason' => 'Retry the same request.'])->assertUnprocessable();
    $this->postJson($path.'/close', ['confirmation' => 'CLOSE PERIOD'])->assertOk();
    $this->postJson($path.'/reopen', ['confirmation' => 'REOPEN PERIOD', 'reason' => 'Finish reviewing the supporting reports.'])
        ->assertOk()->assertJsonCount(2, 'data.reopening_history');
    $after = $this->ledger->report(now()->startOfYear()->toDateString(), now()->toDateString());
    expect($after['summary'])->toBe($before['summary'])
        ->and($after['summary']['retained_profit'])->toBe('850.00')
        ->and($this->bank->fresh()->current_balance)->toBe('1850.00')
        ->and(DB::table('journal_entries')->count())->toBe($journalCount)
        ->and(DB::table('account_transactions')->count())->toBe($cashCount);
    $saved = DB::table('accounting_periods')->where('id', $period->id)->first();
    expect($saved->closed_by)->toBeNull()->and($saved->closed_at)->toBeNull();
    expect(json_decode($saved->reopening_history, true)[0]['previous_closed_at'])->not->toBeNull();
});

test('period reopening requires closing permission and a valid confirmation and reason', function () {
    $period = DB::table('accounting_periods')->first();
    DB::table('accounting_periods')->where('id', $period->id)->update(['status' => 'closed']);
    $path = '/api/accounting/periods/'.$period->uuid.'/reopen';
    $payload = ['confirmation' => 'REOPEN PERIOD', 'reason' => 'Correct an accidental period lock.'];
    $this->maker->givePermissionTo(['accounting.view', 'accounting.manage', 'accounting.post']);
    Sanctum::actingAs($this->maker);
    $this->postJson($path, $payload)->assertForbidden();
    $this->maker->givePermissionTo('accounting.close');
    foreach ([[], ['confirmation' => 'NO'], ['reason' => ''], ['reason' => '   '], ['reason' => 'abc'], ['reason' => str_repeat('x', 1001)], ['reason' => ['invalid']]] as $invalid) {
        $this->postJson($path, $invalid ? [...$payload, ...$invalid] : [])->assertUnprocessable();
    }
    $this->postJson('/api/accounting/periods/'.Str::uuid().'/reopen', $payload)->assertNotFound();
    expect(DB::table('accounting_periods')->where('id', $period->id)->value('status'))->toBe('closed');
    expect(DB::table('accounting_periods')->where('id', $period->id)->value('reopening_history'))->toBeNull();
});

test('an ended lock-only period can be reopened then transferred through separate approval once', function () {
    qaOperationReceipt($this, 850);
    qaOperationHandover($this);
    $period = DB::table('accounting_periods')->first();
    DB::table('accounting_periods')->where('id', $period->id)->update(['end_date' => now()->toDateString()]);
    $this->maker->givePermissionTo(['accounting.view', 'accounting.manage', 'accounting.close']);
    $this->checker->givePermissionTo('accounting.post');
    Sanctum::actingAs($this->maker);
    $periodPath = '/api/accounting/periods/'.$period->uuid;
    $this->postJson($periodPath.'/close', ['confirmation' => 'CLOSE PERIOD'])->assertOk();
    $this->postJson($periodPath.'/reopen', ['confirmation' => 'REOPEN PERIOD', 'reason' => 'Prepare the supported earnings transfer.'])->assertOk();
    $data = qaOperationData($this, 'fiscal_close', ['period_id' => $period->id]);
    $this->postJson('/api/accounting/operations', $data)->assertCreated();
    $path = '/api/accounting/operations/'.$data['uuid'];
    $this->postJson($path.'/approve')->assertForbidden();
    Sanctum::actingAs($this->checker);
    $this->postJson($path.'/approve')->assertOk();
    Sanctum::actingAs($this->maker);
    $this->postJson($path.'/post')->assertOk();
    $this->postJson($path.'/post')->assertOk();
    $report = $this->ledger->report(now()->startOfYear()->toDateString(), now()->toDateString());
    expect($report['summary']['retained_profit'])->toBe('0.00')
        ->and($report['summary']['equity'])->toBe('1850.00')
        ->and($report['summary']['profit'])->toBe('850.00')
        ->and($report['summary']['balance_sheet_difference'])->toBe('0.00')
        ->and($this->bank->fresh()->current_balance)->toBe('1850.00');
    expect(DB::table('journal_entries')->where('source_type', 'fiscal_close')->count())->toBe(1);
    $this->postJson($periodPath.'/reopen', ['confirmation' => 'REOPEN PERIOD', 'reason' => 'Try to reopen the transferred period.'])->assertUnprocessable();
    $this->getJson('/api/accounting/workspace')->assertOk()
        ->assertJsonPath('data.periods.0.can_reopen', false)
        ->assertJsonPath('data.periods.0.reopen_block', 'earningsAlreadyTransferred');
});

test('reopening an ongoing period does not permit early earnings transfer', function () {
    $period = DB::table('accounting_periods')->first();
    $end = now()->addMonth()->toDateString();
    DB::table('accounting_periods')->where('id', $period->id)->update(['end_date' => $end, 'status' => 'closed']);
    $this->maker->givePermissionTo('accounting.close');
    Sanctum::actingAs($this->maker);
    $this->postJson('/api/accounting/periods/'.$period->uuid.'/reopen', ['confirmation' => 'REOPEN PERIOD', 'reason' => 'Continue normal transactions before year end.'])->assertOk();
    $data = [...qaOperationData($this, 'fiscal_close', ['period_id' => $period->id]), 'entry_date' => $end];
    $row = $this->operations->draft($data, $this->maker->id);
    $this->operations->approve($row->uuid, $this->checker->id);
    expect(fn () => $this->operations->post($row->uuid, $this->maker->id))->toThrow(ValidationException::class, 'Select an ended open period and use its end date.');
    expect(DB::table('accounting_periods')->where('id', $period->id)->value('status'))->toBe('open');
    expect(DB::table('journal_entries')->where('source_type', 'fiscal_close')->count())->toBe(0);
});

test('later closed periods must be resolved before reopening an earlier locked period', function () {
    $period = DB::table('accounting_periods')->first();
    DB::table('accounting_periods')->where('id', $period->id)->update(['status' => 'closed']);
    $later = ['uuid' => (string) Str::uuid(), 'name' => 'Later Period', 'start_date' => now()->addYear()->startOfYear()->toDateString(), 'end_date' => now()->addYear()->endOfYear()->toDateString(), 'status' => 'closed'];
    DB::table('accounting_periods')->insert($later);
    $this->maker->givePermissionTo('accounting.close');
    Sanctum::actingAs($this->maker);
    $payload = ['confirmation' => 'REOPEN PERIOD', 'reason' => 'Correct the accidental period locks.'];
    $this->postJson('/api/accounting/periods/'.$period->uuid.'/reopen', $payload)->assertUnprocessable();
    $this->postJson('/api/accounting/periods/'.$later['uuid'].'/reopen', $payload)->assertOk();
    $this->postJson('/api/accounting/periods/'.$period->uuid.'/reopen', $payload)->assertOk();
});

test('a completed zero-profit close cannot be reopened even without a closing journal', function () {
    $period = DB::table('accounting_periods')->first();
    DB::table('accounting_periods')->where('id', $period->id)->update(['end_date' => now()->toDateString()]);
    qaOperation($this, 'fiscal_close', ['period_id' => $period->id]);
    expect(DB::table('journal_entries')->where('source_type', 'fiscal_close')->count())->toBe(0);
    $this->maker->givePermissionTo(['accounting.close', 'accounting.view']);
    Sanctum::actingAs($this->maker);
    $this->postJson('/api/accounting/periods/'.$period->uuid.'/reopen', ['confirmation' => 'REOPEN PERIOD', 'reason' => 'Try reopening a completed zero-profit close.'])->assertUnprocessable();
    $this->getJson('/api/accounting/workspace')->assertOk()
        ->assertJsonPath('data.periods.0.reopen_block', 'earningsAlreadyTransferred');
    expect(DB::table('accounting_periods')->where('id', $period->id)->value('status'))->toBe('closed');
});

test('a later posted earnings transfer blocks reopening an older lock-only period', function () {
    $earlier = ['uuid' => (string) Str::uuid(), 'name' => 'Earlier Lock', 'start_date' => now()->subYear()->startOfYear()->toDateString(), 'end_date' => now()->subYear()->endOfYear()->toDateString(), 'status' => 'closed'];
    DB::table('accounting_periods')->insert($earlier);
    qaOperationReceipt($this, 850);
    qaOperationHandover($this);
    $period = DB::table('accounting_periods')->where('name', '!=', 'Earlier Lock')->first();
    DB::table('accounting_periods')->where('id', $period->id)->update(['end_date' => now()->toDateString()]);
    qaOperation($this, 'fiscal_close', ['period_id' => $period->id]);
    $this->maker->givePermissionTo('accounting.close');
    Sanctum::actingAs($this->maker);
    $this->postJson('/api/accounting/periods/'.$earlier['uuid'].'/reopen', ['confirmation' => 'REOPEN PERIOD', 'reason' => 'Try changing an earlier transferred balance.'])->assertUnprocessable();
    expect(DB::table('accounting_periods')->where('uuid', $earlier['uuid'])->value('status'))->toBe('closed');
    expect(DB::table('journal_entries')->where('source_type', 'fiscal_close')->count())->toBe(1);
});

test('splitting an open calendar preserves balances and creates consecutive dates exactly once', function () {
    qaOperationReceipt($this, 850);
    qaOperationHandover($this);
    $period = DB::table('accounting_periods')->first();
    $this->maker->givePermissionTo(['accounting.view', 'accounting.close']);
    Sanctum::actingAs($this->maker);
    $payload = ['request_uuid' => (string) Str::uuid(), 'confirmation' => 'SPLIT PERIOD', 'end_date' => now()->toDateString(), 'reason' => 'Demonstrate an approved shorter accounting period.'];
    $path = '/api/accounting/periods/'.$period->uuid.'/split';
    $before = $this->ledger->report(now()->startOfYear()->toDateString(), now()->toDateString())['summary'];
    $first = $this->postJson($path, $payload)->assertOk()->assertJsonPath('data.period.end_date', now()->toDateString())
        ->assertJsonPath('data.remaining_period.start_date', now()->addDay()->toDateString())
        ->assertJsonPath('data.remaining_period.end_date', $period->end_date)
        ->assertJsonPath('data.remaining_period.status', 'open');
    $this->postJson($path, $payload)->assertOk()->assertJsonPath('data.remaining_period.uuid', $first->json('data.remaining_period.uuid'));
    expect(DB::table('accounting_periods')->count())->toBe(2)
        ->and($this->bank->fresh()->current_balance)->toBe('1850.00')
        ->and($this->ledger->report(now()->startOfYear()->toDateString(), now()->toDateString())['summary'])->toBe($before);
    $audit = json_decode(DB::table('accounting_periods')->where('id', $period->id)->value('calendar_history'), true);
    expect($audit)->toHaveCount(1)->and($audit[0]['changed_by'])->toBe($this->maker->id)->and($audit[0]['previous_end_date'])->toBe($period->end_date);
    $this->postJson($path, [...$payload, 'reason' => 'Changed data with the same ID.'])->assertUnprocessable();
    $this->getJson('/api/accounting/workspace')->assertOk()->assertJsonPath('data.periods.1.calendar_history.0.reason', $payload['reason']);
});

test('calendar changes require closing permission and valid dates and reasons', function () {
    $period = DB::table('accounting_periods')->first();
    $path = '/api/accounting/periods/'.$period->uuid.'/split';
    $payload = ['request_uuid' => (string) Str::uuid(), 'confirmation' => 'SPLIT PERIOD', 'end_date' => now()->toDateString(), 'reason' => 'Approved calendar change for local QA.'];
    $this->maker->givePermissionTo('accounting.manage');
    Sanctum::actingAs($this->maker);
    $this->postJson($path, $payload)->assertForbidden();
    $this->maker->givePermissionTo('accounting.close');
    foreach ([['confirmation' => 'NO'], ['end_date' => now()->addDay()->toDateString()], ['end_date' => now()->subYear()->toDateString()], ['end_date' => $period->end_date], ['reason' => '  '], ['reason' => str_repeat('x', 1001)], ['request_uuid' => 'invalid']] as $invalid) {
        $this->postJson($path, [...$payload, ...$invalid])->assertUnprocessable();
    }
    DB::table('accounting_periods')->where('id', $period->id)->update(['status' => 'closed']);
    $this->postJson($path, $payload)->assertUnprocessable();
    expect(DB::table('accounting_periods')->count())->toBe(1)->and(DB::table('accounting_periods')->value('calendar_history'))->toBeNull();
});

test('calendar splitting cannot cut off existing posted entries or pending closing requests', function () {
    $period = DB::table('accounting_periods')->first();
    $this->maker->givePermissionTo('accounting.close');
    Sanctum::actingAs($this->maker);
    $path = '/api/accounting/periods/'.$period->uuid.'/split';
    $payload = ['request_uuid' => (string) Str::uuid(), 'confirmation' => 'SPLIT PERIOD', 'end_date' => now()->subDay()->toDateString(), 'reason' => 'Check safeguards before splitting.'];
    $this->postJson($path, $payload)->assertUnprocessable();
    $this->operations->draft(qaOperationData($this, 'fiscal_close', ['period_id' => $period->id]), $this->maker->id);
    $this->postJson($path, [...$payload, 'end_date' => now()->toDateString()])->assertUnprocessable();
    expect(DB::table('accounting_periods')->count())->toBe(1)->and(DB::table('accounting_periods')->value('end_date'))->toBe($period->end_date);
});

test('a split calendar closes earnings through separate users without changing cash and keeps the next period open', function () {
    qaOperationReceipt($this, 850);
    qaOperationHandover($this);
    $period = DB::table('accounting_periods')->first();
    $this->maker->givePermissionTo(['accounting.view', 'accounting.manage', 'accounting.close']);
    $this->checker->givePermissionTo('accounting.post');
    Sanctum::actingAs($this->maker);
    $split = ['request_uuid' => (string) Str::uuid(), 'confirmation' => 'SPLIT PERIOD', 'end_date' => now()->toDateString(), 'reason' => 'Shorten the accounting calendar for closing QA.'];
    $this->postJson('/api/accounting/periods/'.$period->uuid.'/split', $split)->assertOk();
    $data = qaOperationData($this, 'fiscal_close', ['period_id' => $period->id]);
    $this->postJson('/api/accounting/operations', $data)->assertCreated();
    Sanctum::actingAs($this->checker);
    $this->postJson('/api/accounting/operations/'.$data['uuid'].'/approve')->assertOk();
    Sanctum::actingAs($this->maker);
    $this->postJson('/api/accounting/operations/'.$data['uuid'].'/post')->assertOk();
    $this->postJson('/api/accounting/operations/'.$data['uuid'].'/post')->assertOk();
    $report = $this->ledger->report(now()->startOfYear()->toDateString(), now()->toDateString());
    expect($report['summary']['retained_profit'])->toBe('0.00')->and($report['summary']['equity'])->toBe('1850.00')
        ->and($report['summary']['profit'])->toBe('850.00')->and($report['summary']['balance_sheet_difference'])->toBe('0.00')
        ->and($this->bank->fresh()->current_balance)->toBe('1850.00');
    expect(DB::table('accounting_periods')->where('id', $period->id)->value('status'))->toBe('closed');
    expect(DB::table('accounting_periods')->where('id', '!=', $period->id)->value('status'))->toBe('open');
    expect(fn () => $this->ledger->assertOpen(now()->toDateString()))->toThrow(ValidationException::class);
    $this->ledger->assertOpen(now()->addDay()->toDateString());
    expect(DB::table('journal_entries')->where('source_type', 'fiscal_close')->count())->toBe(1);
});

test('document ownership and operation permissions are enforced', function () {
    $this->maker->givePermissionTo(['accounting.manage', 'accounting.view']);
    $this->checker->givePermissionTo('accounting.post');
    Sanctum::actingAs($this->maker);
    $payload = qaOperationData($this, 'project_cost', ['project_id' => $this->project, 'amount_usd' => 50]);
    $this->postJson('/api/accounting/operations', $payload)->assertCreated();
    $this->postJson('/api/accounting/operations/'.$payload['uuid'].'/approve')->assertForbidden();
    $file = app(AccountingEvidenceService::class)->upload((string) Str::uuid(), UploadedFile::fake()->create('review.txt', 1, 'text/plain'), $this->checker->id);
    $payload['uuid'] = (string) Str::uuid();
    $payload['evidence_uuid'] = $file->uuid;
    $this->postJson('/api/accounting/operations', $payload)->assertUnprocessable();
    $this->getJson('/api/accounting/workspace')->assertOk()->assertJsonPath('data.report.summary.balance_sheet_difference', '0.00');
});

test('cancellation before handover refunds the full advance and preserves receipts', function () {
    qaOperationReceipt($this, 200);
    qaOperation($this, 'sale_cancellation', ['apartment_sale_id' => $this->sale->id]);
    expect($this->operations->balance('2900', ['apartment_sale_id' => $this->sale->id]))->toBe(-20000);
    expect($this->operations->balance('2200', ['apartment_sale_id' => $this->sale->id]))->toBe(0);
    expect($this->sale->fresh()->installments()->first()->paid_amount)->toBe('200.00');
    qaOperation($this, 'customer_refund', ['apartment_sale_id' => $this->sale->id, 'account_id' => $this->bank->id, 'amount_usd' => 200]);
    expect($this->bank->fresh()->current_balance)->toBe('1000.00');
    expect($this->ledger->report(now()->startOfYear()->toDateString(), now()->toDateString())['summary']['profit'])->toBe('0.00');
});

test('bank statement rows import retry match and reject double matching without changing cash', function () {
    $this->maker->givePermissionTo(['accounting.manage', 'accounting.view']);
    Sanctum::actingAs($this->maker);
    qaOperationReceipt($this, 200);
    $transaction = DB::table('account_transactions')->where('reference_type', 'installment_payment')->first();
    $uuid = (string) Str::uuid();
    $payload = ['account_id' => $this->bank->id, 'evidence_uuid' => $this->evidence->uuid,
        'lines' => [['uuid' => $uuid, 'transaction_date' => now()->toDateString(), 'reference' => 'BANK-1', 'direction' => 'in', 'amount' => '200.00']]];
    $this->postJson('/api/accounting/statement-lines', $payload)->assertOk();
    $this->postJson('/api/accounting/statement-lines', $payload)->assertOk();
    expect(DB::table('bank_statement_lines')->count())->toBe(1);
    $this->postJson('/api/accounting/statement-lines/'.$uuid.'/match', ['transaction_id' => $transaction->id])->assertOk();
    $this->postJson('/api/accounting/statement-lines/'.$uuid.'/match', ['transaction_id' => $transaction->id])->assertOk();
    $payload['lines'][0]['uuid'] = (string) Str::uuid();
    $payload['lines'][0]['reference'] = 'BANK-2';
    $this->postJson('/api/accounting/statement-lines', $payload)->assertOk();
    $this->postJson('/api/accounting/statement-lines/'.$payload['lines'][0]['uuid'].'/match', ['transaction_id' => $transaction->id])->assertUnprocessable();
    expect($this->bank->fresh()->current_balance)->toBe('1200.00');
});

test('new purchase requests require a current procurement check and a different approver', function () {
    $vendor = DB::table('vendors')->insertGetId(['name' => 'QA Supplier']);
    $request = PurchaseRequest::create(['uuid' => Str::uuid(), 'request_no' => 'PR-REVIEW', 'vendor_id' => $vendor, 'status' => 'pending']);
    $item = $request->items()->create(['uuid' => Str::uuid(), 'item_kind' => 'asset', 'asset_name' => 'Desk', 'quantity_requested' => 2, 'quantity_approved' => 2, 'estimated_unit_price' => 10]);
    expect($request->procurement_review_required)->toBeTrue();
    expect(fn () => $request->update(['status' => 'approved', 'approved_by_user_id' => $this->checker->id]))->toThrow(ValidationException::class);
    $request->refresh()->forceFill(['procurement_reviewed_by' => $this->maker->id, 'procurement_reviewed_at' => now(), 'procurement_review_hash' => $request->procurementFingerprint()])->save();
    expect(fn () => $request->update(['status' => 'approved', 'approved_by_user_id' => $this->maker->id]))->toThrow(ValidationException::class);
    $request->refresh();
    $item->update(['quantity_requested' => 3]);
    expect(fn () => $request->update(['status' => 'approved', 'approved_by_user_id' => $this->checker->id]))->toThrow(ValidationException::class);
    $request->refresh()->forceFill(['procurement_review_hash' => $request->procurementFingerprint()])->save();
    $request->update(['status' => 'approved', 'approved_by_user_id' => $this->checker->id]);
    expect($request->fresh()->status)->toBe('approved');
});
