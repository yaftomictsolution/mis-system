<?php

use App\Models\Account;
use App\Models\AccountTransaction;
use App\Models\ExchangeRate;
use App\Models\Expense;
use App\Models\PurchaseRequest;
use App\Models\PurchaseRequestItem;
use App\Models\User;
use App\Services\AccountingEvidenceService;
use App\Services\AccountingService;
use App\Services\AccountLedgerService;
use App\Services\ProcurementAccountingService;
use App\Support\AccountingMoney as Money;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Storage;
use Illuminate\Support\Str;
use Illuminate\Validation\ValidationException;
use Laravel\Sanctum\Sanctum;

beforeEach(function () {
    require base_path('tests/Fixtures/accounting-schema.php');
    $this->maker = User::create(['uuid' => Str::uuid(), 'name' => 'Maker', 'email' => 'maker@example.test', 'password' => bcrypt('test-only'), 'status' => 'active']);
    $this->checker = User::create(['uuid' => Str::uuid(), 'name' => 'Checker', 'email' => 'checker@example.test', 'password' => bcrypt('test-only'), 'status' => 'active']);
    $this->ledger = app(AccountingService::class);
    $this->draft = ['uuid' => (string) Str::uuid(), 'entry_date' => now()->toDateString(), 'source_reference' => 'Invoice TEST-1', 'description' => 'Recognize an approved receivable', 'lines' => [['ledger_account_id' => $this->ledger->accountId('1200'), 'debit' => '100.10'], ['ledger_account_id' => $this->ledger->accountId('4100'), 'credit' => '100.10']]];
});

function qaAccountingBank(): Account
{
    $account = DB::transaction(fn () => Account::create(['uuid' => Str::uuid(), 'name' => 'Test Bank', 'account_type' => 'bank', 'bank_name' => 'Bank', 'currency' => 'USD', 'opening_balance' => '0.00', 'current_balance' => '0.00', 'status' => 'active']));
    $funding = app(AccountLedgerService::class)->postModuleTransaction(
        $account->id,
        1000,
        'USD',
        'in',
        'qa_funding',
        'accounting_controlled_payment',
        (string) Str::uuid(),
        'QA only: owner capital contribution',
        actorId: null,
        metadata: ['offset_code' => '3100'],
    );
    app(AccountingService::class)->cashTransaction($funding['transaction']);

    return $account->fresh();
}

function qaAccountingOrder(object $test): object
{
    $vendor = DB::table('vendors')->insertGetId(['name' => 'QA Supplier']);
    $material = DB::table('materials')->insertGetId(['name' => 'QA Cement']);
    $request = PurchaseRequest::create(['uuid' => Str::uuid(), 'request_no' => 'PR-QA', 'vendor_id' => $vendor, 'status' => 'approved']);
    PurchaseRequestItem::create(['uuid' => Str::uuid(), 'purchase_request_id' => $request->id, 'item_kind' => 'material', 'material_id' => $material, 'quantity_approved' => 10, 'quantity_received' => 0, 'estimated_unit_price' => 10]);
    $order = app(ProcurementAccountingService::class)->order(['uuid' => (string) Str::uuid(), 'purchase_request_id' => $request->id, 'order_date' => now()->toDateString(), 'document_reference' => 'Quotation QA'], $test->maker->id);

    return app(ProcurementAccountingService::class)->approveOrder($order->uuid, $test->checker->id);
}

test('supplier quotes price only the approved items and never change the approved quantities', function () {
    $supplier = DB::table('vendors')->insertGetId(['name' => 'QA supplier']);
    $request = PurchaseRequest::create(['uuid' => Str::uuid(), 'request_no' => 'PR-QUOTE', 'vendor_id' => $supplier, 'status' => 'approved']);
    $item = PurchaseRequestItem::create([
        'uuid' => Str::uuid(), 'purchase_request_id' => $request->id, 'item_kind' => 'material',
        'material_id' => DB::table('materials')->insertGetId(['name' => 'QA material']),
        'quantity_approved' => 10, 'quantity_received' => 0, 'estimated_unit_price' => 10,
    ]);
    $data = [
        'uuid' => (string) Str::uuid(), 'purchase_request_id' => $request->id,
        'order_date' => now()->toDateString(), 'document_reference' => 'QA-QUOTE',
        'items' => [['id' => $item->id + 1, 'unit_price' => '12.50', 'quantity' => 500]],
    ];
    $service = app(ProcurementAccountingService::class);
    expect(fn () => $service->order($data, $this->maker->id))->toThrow(ValidationException::class);
    $data['items'][0]['id'] = $item->id;
    $order = $service->order($data, $this->maker->id);
    expect((float) $order->total_usd)->toBe(125.0)
        ->and((float) $item->fresh()->estimated_unit_price)->toBe(10.0)
        ->and($service->order($data, $this->maker->id)->id)->toBe($order->id);
});

test('money uses integer cents and rejects invalid precision', function () {
    expect(Money::cents('0.10') + Money::cents('0.20'))->toBe(30);
    expect(Money::decimal(-12345))->toBe('-123.45');
    expect(fn () => Money::cents('1.001'))->toThrow(ValidationException::class);
});

test('draft retry is idempotent and creator cannot post their own draft', function () {
    $entry = $this->ledger->draft($this->draft, $this->maker->id);
    expect($this->ledger->draft($this->draft, $this->maker->id)->id)->toBe($entry->id);
    expect(fn () => $this->ledger->post($entry->uuid, $this->maker->id))->toThrow(ValidationException::class);
    $this->ledger->post($entry->uuid, $this->checker->id);
    $this->ledger->post($entry->uuid, $this->checker->id);
    expect(DB::table('journal_entries')->count())->toBe(1);
    expect($this->ledger->report(now()->startOfYear()->toDateString(), now()->toDateString())['summary']['profit'])->toBe('100.10');
});

test('unbalanced and two sided lines are rejected without partial entries', function () {
    $this->draft['lines'][1]['credit'] = '100.09';
    expect(fn () => $this->ledger->draft($this->draft, $this->maker->id))->toThrow(ValidationException::class);
    $this->draft['lines'][1]['credit'] = '100.10';
    $this->draft['lines'][0]['credit'] = '10';
    expect(fn () => $this->ledger->draft($this->draft, $this->maker->id))->toThrow(ValidationException::class);
    expect(DB::table('journal_entries')->count())->toBe(0);
});

test('draft UUID cannot overwrite a different amount or owner', function () {
    $this->ledger->draft($this->draft, $this->maker->id);
    expect(fn () => $this->ledger->draft($this->draft, $this->checker->id))->toThrow(ValidationException::class);
    $this->draft['description'] = 'Changed';
    expect(fn () => $this->ledger->draft($this->draft, $this->maker->id))->toThrow(ValidationException::class);
});

test('manual reversal preserves history and offsets exactly once', function () {
    $entry = $this->ledger->draft($this->draft, $this->maker->id);
    $this->ledger->post($entry->uuid, $this->checker->id);
    $first = $this->ledger->reverse($entry->uuid, now()->toDateString(), 'Correction', $this->checker->id);
    $second = $this->ledger->reverse($entry->uuid, now()->toDateString(), 'Correction', $this->checker->id);
    expect($first->id)->toBe($second->id);
    expect(DB::table('journal_entries')->count())->toBe(2);
    $report = $this->ledger->report(now()->startOfYear()->toDateString(), now()->toDateString());
    expect($report['summary']['profit'])->toBe('0.00');
    expect($report['summary']['balance_sheet_difference'])->toBe('0.00');
});

test('cash payment updates bank once and posts one balanced journal', function () {
    $account = qaAccountingBank();
    $posting = app(AccountLedgerService::class)->postModuleTransaction($account->id, 25.12, 'USD', 'out', 'expenses', 'expense_payment', (string) Str::uuid(), 'QA expense', actorId: $this->maker->id);
    $this->ledger->cashTransaction($posting['transaction']);
    expect($account->fresh()->current_balance)->toBe('974.88');
    expect(DB::table('journal_entries')->count())->toBe(2);
    expect(Money::cents(DB::table('journal_lines')->sum('debit')))->toBe(Money::cents(DB::table('journal_lines')->sum('credit')));
    expect($this->ledger->report(now()->startOfYear()->toDateString(), now()->toDateString())['summary']['profit'])->toBe('-25.12');
});

test('closed period rolls back the payment and cash balance', function () {
    $account = qaAccountingBank();
    DB::table('accounting_periods')->update(['status' => 'closed']);
    expect(fn () => app(AccountLedgerService::class)->postModuleTransaction($account->id, 25, 'USD', 'out', 'expenses', 'expense_payment', (string) Str::uuid(), 'Closed period'))->toThrow(ValidationException::class);
    expect($account->fresh()->current_balance)->toBe('1000.00');
    expect(AccountTransaction::where('module', 'expenses')->count())->toBe(0);
});

test('manual journals cannot desynchronize operational cash accounts', function () {
    $account = qaAccountingBank();
    $this->draft['lines'][0]['ledger_account_id'] = DB::table('ledger_accounts')->where('payment_account_id', $account->id)->value('id');
    expect(fn () => $this->ledger->draft($this->draft, $this->maker->id))->toThrow(ValidationException::class);
    expect(fn () => $account->update(['opening_balance' => '2000.00']))->toThrow(ValidationException::class);
});

test('goods receipt invoice approval and partial payment reconcile without double cost', function () {
    $account = qaAccountingBank();
    $service = app(ProcurementAccountingService::class);
    $order = qaAccountingOrder($this);
    $request = PurchaseRequest::find($order->purchase_request_id);
    $request->items()->update(['quantity_received' => 10]);
    $service->recordReceipt($request, now()->toDateString(), $this->maker->id);
    $service->recordReceipt($request, now()->toDateString(), $this->maker->id);
    $invoice = $service->invoice(['uuid' => (string) Str::uuid(), 'purchase_order_id' => $order->id, 'invoice_number' => 'SUP-QA-1', 'invoice_date' => now()->toDateString(), 'due_date' => now()->addDays(30)->toDateString(), 'amount_usd' => '100.00', 'document_reference' => 'SUP-QA-1'], $this->maker->id);
    expect(fn () => $service->approveInvoice($invoice->uuid, $this->maker->id))->toThrow(ValidationException::class);
    $service->approveInvoice($invoice->uuid, $this->checker->id);
    $payment = ['uuid' => (string) Str::uuid(), 'account_id' => $account->id, 'amount_usd' => '40.00', 'payment_date' => now()->toDateString(), 'document_reference' => 'VOUCHER-QA'];
    $service->pay($invoice->uuid, $payment, $this->maker->id);
    $service->pay($invoice->uuid, $payment, $this->maker->id);
    expect($account->fresh()->current_balance)->toBe('960.00');
    expect(DB::table('supplier_invoices')->value('paid_usd'))->toEqual(40);
    expect(DB::table('supplier_invoice_payments')->count())->toBe(1);
    $report = $this->ledger->report(now()->startOfYear()->toDateString(), now()->toDateString());
    expect(collect($report['trial_balance'])->firstWhere('code', '2100')['balance'])->toBe('60.00');
    expect(collect($report['trial_balance'])->firstWhere('code', '1300')['balance'])->toBe('100.00');
    expect($report['summary']['profit'])->toBe('0.00');
    expect($report['summary']['balance_sheet_difference'])->toBe('0.00');
    $payment['uuid'] = (string) Str::uuid();
    $payment['amount_usd'] = '61.00';
    expect(fn () => $service->pay($invoice->uuid, $payment, $this->maker->id))->toThrow(ValidationException::class);
    expect($account->fresh()->current_balance)->toBe('960.00');
});

test('invoice cannot be created before goods are received', function () {
    $order = qaAccountingOrder($this);
    expect(fn () => app(ProcurementAccountingService::class)->invoice(['uuid' => (string) Str::uuid(), 'purchase_order_id' => $order->id, 'invoice_number' => 'NO-GOODS', 'invoice_date' => now()->toDateString(), 'due_date' => now()->toDateString(), 'amount_usd' => '100.00', 'document_reference' => 'SUP'], $this->maker->id))->toThrow(ValidationException::class);
    expect(DB::table('supplier_invoices')->count())->toBe(0);
});

test('API permissions protect accounting and maker checker posting', function () {
    Sanctum::actingAs($this->maker);
    $this->getJson('/api/accounting/workspace')->assertForbidden();
    $this->postJson('/api/accounting/journals', $this->draft)->assertForbidden();
    $this->maker->givePermissionTo(['accounting.view', 'accounting.manage', 'accounting.post']);
    Storage::fake('local');
    $file = app(AccountingEvidenceService::class)->upload((string) Str::uuid(), UploadedFile::fake()->create('invoice.pdf', 1, 'application/pdf'), $this->maker->id);
    $this->draft['evidence_uuid'] = $file->uuid;
    $this->postJson('/api/accounting/journals', $this->draft)->assertCreated();
    $this->postJson('/api/accounting/journals/'.$this->draft['uuid'].'/post')->assertUnprocessable();
    $this->getJson('/api/accounting/workspace')->assertOk()->assertHeader('Cache-Control', 'no-store, private');
    $this->checker->givePermissionTo('accounting.post');
    Sanctum::actingAs($this->checker);
    $this->postJson('/api/accounting/journals/'.$this->draft['uuid'].'/post')->assertOk();
});

test('project budgets reject duplicate scopes but allow different townships', function () {
    $project = DB::table('projects')->insertGetId(['name' => 'QA Project']);
    $township = DB::table('townships')->insertGetId(['project_id' => $project, 'name' => 'QA Township']);
    $other = DB::table('townships')->insertGetId(['project_id' => $project, 'name' => 'QA Township 2']);
    $this->maker->givePermissionTo('project_budgets.manage');
    Sanctum::actingAs($this->maker);
    $data = ['uuid' => (string) Str::uuid(), 'project_id' => $project, 'township_id' => $township, 'phase' => '2', 'building' => 'A', 'cost_category' => 'materials', 'amount_usd' => '100.00'];
    $this->postJson('/api/accounting/budgets', $data)->assertOk();
    $data['uuid'] = (string) Str::uuid();
    $this->postJson('/api/accounting/budgets', $data)->assertUnprocessable();
    $data['township_id'] = $other;
    $this->postJson('/api/accounting/budgets', $data)->assertOk();
});

test('existing cash is initialized from the current balance only once', function () {
    $bank = Account::withoutEvents(fn () => Account::create(['uuid' => Str::uuid(), 'name' => 'Existing Bank', 'account_type' => 'bank', 'bank_name' => 'Bank', 'currency' => 'USD', 'opening_balance' => '1000.00', 'current_balance' => '350.00', 'status' => 'active']));
    expect(fn () => $this->ledger->paymentAccount($bank))->toThrow(ValidationException::class);
    $this->ledger->opening($bank);
    $this->ledger->opening($bank);
    expect(DB::table('journal_entries')->count())->toBe(1);
    expect(DB::table('ledger_accounts')->where('payment_account_id', $bank->id)->value('opening_amount_native'))->toEqual(350);
    expect($bank->fresh()->current_balance)->toBe('350.00');
    $report = $this->ledger->report(now()->startOfMonth()->toDateString(), now()->toDateString());
    expect($report['summary']['net_cash_movement'])->toBe('0.00');
    expect($report['summary']['balance_sheet_difference'])->toBe('0.00');
});

test('the first payment after a reset restores default ledgers without duplicating its journal', function () {
    DB::table('ledger_accounts')->delete();
    DB::table('accounting_periods')->delete();

    $bank = qaAccountingBank();
    $this->ledger->cashTransaction($bank->transactions()->firstOrFail());

    expect($bank->current_balance)->toBe('1000.00')
        ->and(DB::table('ledger_accounts')->where('payment_account_id', $bank->id)->count())->toBe(1)
        ->and(DB::table('ledger_accounts')->where('code', '1250')->count())->toBe(1)
        ->and(DB::table('accounting_periods')->where('status', 'open')->count())->toBe(1)
        ->and(DB::table('journal_entries')->count())->toBe(1);
});

test('accounting initialization restores empty reset templates and never duplicates opening balances', function () {
    $templateCount = DB::table('ledger_accounts')->count();
    DB::table('ledger_accounts')->delete();
    DB::table('accounting_periods')->delete();
    $usersBefore = DB::table('users')->orderBy('id')->get(['id', 'email', 'password'])->toJson();

    expect(Account::count())->toBe(0);
    expect(DB::table('journal_entries')->count())->toBe(0);
    Sanctum::actingAs($this->maker);
    $this->postJson('/api/accounting/initialize', ['confirmation' => 'INITIALIZE ACCOUNTING'])->assertForbidden();
    expect(DB::table('ledger_accounts')->count())->toBe(0);
    $this->maker->givePermissionTo('accounting.close');
    $this->postJson('/api/accounting/initialize', ['confirmation' => 'INITIALIZE ACCOUNTING'])->assertOk();
    expect(DB::table('ledger_accounts')->count())->toBe($templateCount);
    expect(DB::table('accounting_periods')->count())->toBe(1);
    expect(Account::count())->toBe(0);
    expect(DB::table('journal_entries')->count())->toBe(0);
    expect(DB::table('users')->orderBy('id')->get(['id', 'email', 'password'])->toJson())->toBe($usersBefore);

    $bank = qaAccountingBank();
    $this->postJson('/api/accounting/initialize', ['confirmation' => 'INITIALIZE ACCOUNTING'])->assertOk();
    $this->postJson('/api/accounting/initialize', ['confirmation' => 'INITIALIZE ACCOUNTING'])->assertOk();
    expect(Account::count())->toBe(1);
    expect(DB::table('ledger_accounts')->count())->toBe($templateCount + 1);
    expect(DB::table('accounting_periods')->count())->toBe(1);
    expect(DB::table('journal_entries')->count())->toBe(1);
    expect($bank->fresh()->current_balance)->toBe('1000.00');
    expect($this->ledger->report(now()->startOfYear()->toDateString(), now()->toDateString())['summary']['balance_sheet_difference'])->toBe('0.00');
});

test('statement matching uses account transactions without changing the bank balance', function () {
    $bank = qaAccountingBank();
    app(AccountLedgerService::class)->postModuleTransaction($bank->id, 25, 'USD', 'out', 'expenses', 'expense_payment', (string) Str::uuid(), 'QA expense');
    $this->maker->givePermissionTo('accounting.manage');
    Sanctum::actingAs($this->maker);
    $data = ['uuid' => (string) Str::uuid(), 'account_id' => $bank->id, 'statement_date' => now()->toDateString(), 'statement_balance' => '980.00', 'outstanding_deposits' => '0.00', 'outstanding_payments' => '5.00', 'document_reference' => 'STATEMENT-1'];
    $this->postJson('/api/accounting/reconciliations', $data)->assertOk()->assertJsonPath('data.status', 'matched');
    $this->postJson('/api/accounting/reconciliations', $data)->assertOk();
    expect(DB::table('bank_reconciliations')->count())->toBe(1);
    expect($bank->fresh()->current_balance)->toBe('975.00');
    $data['statement_balance'] = '1000.00';
    $this->postJson('/api/accounting/reconciliations', $data)->assertUnprocessable();
});

test('period closing rejects pending journals and then blocks new postings', function () {
    $entry = $this->ledger->draft($this->draft, $this->maker->id);
    $this->checker->givePermissionTo(['accounting.close', 'accounting.post']);
    Sanctum::actingAs($this->checker);
    $period = DB::table('accounting_periods')->value('uuid');
    $this->postJson('/api/accounting/periods/'.$period.'/close', ['confirmation' => 'CLOSE PERIOD'])->assertUnprocessable();
    $this->ledger->post($entry->uuid, $this->checker->id);
    $this->postJson('/api/accounting/periods/'.$period.'/close', ['confirmation' => 'CLOSE PERIOD'])->assertOk();
    $this->draft['uuid'] = (string) Str::uuid();
    expect(fn () => $this->ledger->draft($this->draft, $this->maker->id))->toThrow(ValidationException::class);
});

test('partial goods receipts post only the incremental inventory value', function () {
    $service = app(ProcurementAccountingService::class);
    $order = qaAccountingOrder($this);
    $request = PurchaseRequest::find($order->purchase_request_id);
    $request->items()->update(['quantity_received' => 4]);
    $service->recordReceipt($request, now()->toDateString(), $this->maker->id);
    $request->items()->update(['quantity_received' => 10]);
    $service->recordReceipt($request, now()->toDateString(), $this->maker->id);
    $service->recordReceipt($request, now()->toDateString(), $this->maker->id);
    expect(DB::table('journal_entries')->where('source_type', 'goods_receipt')->count())->toBe(2);
    $report = $this->ledger->report(now()->startOfYear()->toDateString(), now()->toDateString());
    expect(collect($report['trial_balance'])->firstWhere('code', '1300')['balance'])->toBe('100.00');
    expect(collect($report['trial_balance'])->firstWhere('code', '2700')['balance'])->toBe('100.00');
    expect($report['summary']['balance_sheet_difference'])->toBe('0.00');
});

test('only the creator can delete an unapproved supplier invoice', function () {
    $service = app(ProcurementAccountingService::class);
    $order = qaAccountingOrder($this);
    $request = PurchaseRequest::find($order->purchase_request_id);
    $request->items()->update(['quantity_received' => 10]);
    $service->recordReceipt($request, now()->toDateString(), $this->maker->id);
    $invoice = $service->invoice(['uuid' => (string) Str::uuid(), 'purchase_order_id' => $order->id, 'invoice_number' => 'DELETE-QA', 'invoice_date' => now()->toDateString(), 'due_date' => now()->toDateString(), 'amount_usd' => '100.00', 'document_reference' => 'DELETE-QA'], $this->maker->id);
    $this->checker->givePermissionTo('supplier_invoices.manage');
    Sanctum::actingAs($this->checker);
    $this->deleteJson('/api/accounting/invoices/'.$invoice->uuid)->assertUnprocessable();
    $this->maker->givePermissionTo('supplier_invoices.manage');
    Sanctum::actingAs($this->maker);
    $this->deleteJson('/api/accounting/invoices/'.$invoice->uuid)->assertOk();
    expect(DB::table('supplier_invoices')->count())->toBe(0);
    expect(DB::table('journal_entries')->where('source_type', 'goods_receipt')->count())->toBe(1);
});

test('procurement-only readers do not receive general ledger or payment vouchers', function () {
    $this->maker->givePermissionTo('purchase_orders.create');
    Sanctum::actingAs($this->maker);
    $response = $this->getJson('/api/accounting/workspace')->assertOk()->json('data');
    expect($response)->not->toHaveKey('report')->not->toHaveKey('accounts');
    expect($response['payments'])->toBe([]);
});

test('AFN bank transactions keep native balances and post the USD equivalent', function () {
    ExchangeRate::create(['uuid' => Str::uuid(), 'rate' => '64.000000', 'base_currency' => 'USD', 'quote_currency' => 'AFN', 'effective_date' => now()->toDateString(), 'is_active' => true]);
    $bank = DB::transaction(fn () => Account::create(['uuid' => Str::uuid(), 'name' => 'AFN Bank', 'account_type' => 'bank', 'bank_name' => 'Bank', 'currency' => 'AFN', 'opening_balance' => '64000.00', 'current_balance' => '64000.00', 'status' => 'active']));
    app(AccountLedgerService::class)->postModuleTransaction($bank->id, 64, 'AFN', 'out', 'expenses', 'expense_payment', (string) Str::uuid(), 'AFN expense');
    expect($bank->fresh()->current_balance)->toBe('63936.00');
    $report = $this->ledger->report(now()->startOfYear()->toDateString(), now()->toDateString());
    expect($report['summary']['expenses'])->toBe('1.00');
    expect($report['summary']['assets'])->toBe('999.00');
    expect($report['summary']['balance_sheet_difference'])->toBe('0.00');
});

test('salary journal reconciles gross salary with cash tax and advance settlement', function () {
    $bank = qaAccountingBank();
    $payments = app(AccountLedgerService::class);
    $payments->postModuleTransaction($bank->id, 10, 'USD', 'out', 'payroll', 'salary_advance', (string) Str::uuid(), 'Advance');
    $salaryUuid = (string) Str::uuid();
    DB::table('salary_payments')->insert(['uuid' => $salaryUuid, 'gross_salary_usd' => 100, 'tax_deducted_usd' => 5, 'advance_deducted_usd' => 10]);
    $payments->postModuleTransaction($bank->id, 85, 'USD', 'out', 'payroll', 'salary_payment', $salaryUuid, 'Net salary');
    $report = $this->ledger->report(now()->startOfYear()->toDateString(), now()->toDateString());
    expect($report['summary']['expenses'])->toBe('100.00');
    expect(collect($report['trial_balance'])->firstWhere('code', '1900')['balance'])->toBe('0.00');
    expect(collect($report['trial_balance'])->firstWhere('code', '2500')['balance'])->toBe('5.00');
    expect($bank->fresh()->current_balance)->toBe('905.00');
    expect($report['summary']['balance_sheet_difference'])->toBe('0.00');
});

test('invoice-only payers can select a payment account without accessing the general ledger', function () {
    $bank = qaAccountingBank();
    $this->maker->givePermissionTo('supplier_invoices.pay');
    Sanctum::actingAs($this->maker);
    $response = $this->getJson('/api/accounting/workspace')->assertOk()->json('data');
    expect($response)->not->toHaveKey('report')->not->toHaveKey('entries');
    expect($response['accounts'][0]['id'])->toBe($bank->id);
});

test('operational expense reversal restores cash and offsets the original journal once', function () {
    $bank = qaAccountingBank();
    $payments = app(AccountLedgerService::class);
    $uuid = (string) Str::uuid();
    $posting = $payments->postModuleTransaction($bank->id, 25, 'USD', 'out', 'expenses', 'expense', $uuid, 'QA expense');
    $expense = Expense::create(['uuid' => $uuid, 'account_transaction_id' => $posting['transaction']->id]);
    $payments->reverseLinkedExpensePosting($expense, $this->maker->id);
    $payments->reverseLinkedExpensePosting($expense->fresh(), $this->maker->id);
    $report = $this->ledger->report(now()->startOfYear()->toDateString(), now()->toDateString());
    expect($bank->fresh()->current_balance)->toBe('1000.00');
    expect(AccountTransaction::count())->toBe(3);
    expect(DB::table('journal_entries')->where('source_type', 'expense_reversal')->count())->toBe(1);
    expect($report['summary']['expenses'])->toBe('0.00');
    expect($report['summary']['balance_sheet_difference'])->toBe('0.00');
});
