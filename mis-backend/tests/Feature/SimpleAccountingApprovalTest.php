<?php

use App\Models\Account;
use App\Models\Expense;
use App\Models\ExpenseCategory;
use App\Models\User;
use App\Services\AccountingService;
use App\Services\AccountLedgerService;
use App\Services\AccountingEvidenceService;
use App\Services\AccountingOperationsService;
use App\Services\ExpenseApprovalService;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Storage;
use Illuminate\Support\Str;
use Illuminate\Testing\TestResponse;
use Laravel\Sanctum\Sanctum;

beforeEach(function () {
    require base_path('tests/Fixtures/accounting-schema.php');
    Storage::fake('local');
    $this->maker = User::create(['uuid' => Str::uuid(), 'name' => 'Expense Maker', 'email' => 'expense@example.test', 'password' => bcrypt('test-only'), 'status' => 'active']);
    $this->reviewer = User::create(['uuid' => Str::uuid(), 'name' => 'Reviewer', 'email' => 'reviewer@example.test', 'password' => bcrypt('test-only'), 'status' => 'active']);
    $this->maker->givePermissionTo(['accounting.view', 'accounting.manage']);
    $this->reviewer->givePermissionTo(['accounting.view', 'accounting.post']);
    $this->bank = DB::transaction(fn () => Account::create(['uuid' => Str::uuid(), 'name' => 'Training Bank', 'account_type' => 'bank', 'bank_name' => 'QA', 'currency' => 'USD', 'opening_balance' => 0, 'current_balance' => 0, 'status' => 'active']));
    $funding = app(AccountLedgerService::class)->postModuleTransaction($this->bank->id, 1000, 'USD', 'in', 'qa_funding', 'accounting_controlled_payment', (string) Str::uuid(), 'QA only: owner capital contribution', actorId: $this->maker->id, metadata: ['offset_code' => '3100']);
    app(AccountingService::class)->cashTransaction($funding['transaction']);
    $this->category = ExpenseCategory::create(['uuid' => Str::uuid(), 'name' => 'Office Supplies QA', 'ledger_account_code' => '5600', 'is_active' => true]);
    $this->evidence = app(AccountingEvidenceService::class)->upload((string) Str::uuid(), UploadedFile::fake()->createWithContent('receipt.txt', 'Training receipt for office supplies'), $this->maker->id);
    $this->payload = ['uuid' => (string) Str::uuid(), 'expense_number' => 'EXP-SIMPLE-001', 'expense_date' => now()->toDateString(), 'amount' => 100, 'currency_code' => 'USD', 'account_id' => $this->bank->id,
        'expense_category_uuid' => $this->category->uuid, 'money_recipient' => 'QA Supplier', 'expense_description' => 'Training supplies', 'evidence_uuids' => [$this->evidence->uuid]];
    Sanctum::actingAs($this->maker);
});

function simpleExpenseReview(object $test, string $action = 'approve'): TestResponse
{
    $expense = Expense::where('uuid', $test->payload['uuid'])->firstOrFail();
    $token = app(ExpenseApprovalService::class)->token($expense);
    Sanctum::actingAs($test->reviewer);

    return $test->postJson('/api/accounting/expense-requests/'.$expense->uuid.'/'.$action, ['review_token' => $token, 'reason' => 'Training reviewer decision']);
}

test('saving an expense creates one review record and notifies reviewer without paying', function () {
    $this->postJson('/api/expenses', $this->payload)->assertCreated()->assertJsonPath('data.approval_status', 'pending');
    expect($this->bank->fresh()->current_balance)->toBe('1000.00');
    expect(DB::table('account_transactions')->where('module', 'expenses')->count())->toBe(0);
    expect(DB::table('notifications')->where('notifiable_id', $this->reviewer->id)->count())->toBe(1);
    $this->postJson('/api/expenses', $this->payload)->assertOk();
    expect(Expense::count())->toBe(1);
    expect(DB::table('notifications')->count())->toBe(1);
    Sanctum::actingAs($this->reviewer);
    $this->getJson('/api/accounting/workspace')->assertOk()->assertJsonPath('data.expense_requests.0.reference', 'EXP-SIMPLE-001');
});

test('different reviewer can approve and pay atomically with only review permission', function () {
    $this->postJson('/api/expenses', $this->payload)->assertCreated();
    simpleExpenseReview($this)->assertOk()->assertJsonPath('data.payment_status', 'paid');
    expect($this->bank->fresh()->current_balance)->toBe('900.00');
    expect(DB::table('account_transactions')->where('module', 'expenses')->count())->toBe(1);
    expect(Expense::first()->approved_by)->toBe($this->reviewer->id);
    $this->getJson('/api/accounting/workspace')->assertJsonPath('data.expense_requests.0.status', 'posted');
});

test('repeat approval cannot duplicate the expense payment or journal', function () {
    $this->postJson('/api/expenses', $this->payload)->assertCreated();
    simpleExpenseReview($this)->assertOk();
    simpleExpenseReview($this)->assertOk();
    expect(DB::table('account_transactions')->where('module', 'expenses')->count())->toBe(1);
    expect(DB::table('journal_entries')->where('source_type', 'expense')->count())->toBe(1);
    expect($this->bank->fresh()->current_balance)->toBe('900.00');
});

test('self approval is forbidden even with review permission', function () {
    $this->postJson('/api/expenses', $this->payload)->assertCreated();
    $this->maker->givePermissionTo('accounting.post');
    $token = app(ExpenseApprovalService::class)->token(Expense::first());
    $this->postJson('/api/accounting/expense-requests/'.$this->payload['uuid'].'/approve', ['review_token' => $token])->assertUnprocessable();
    expect($this->bank->fresh()->current_balance)->toBe('1000.00');
});

test('stale review cannot approve a changed amount', function () {
    $this->postJson('/api/expenses', $this->payload)->assertCreated();
    $token = app(ExpenseApprovalService::class)->token(Expense::first());
    $this->putJson('/api/expenses/'.$this->payload['uuid'], [...$this->payload, 'amount' => 200])->assertOk();
    Sanctum::actingAs($this->reviewer);
    $this->postJson('/api/accounting/expense-requests/'.$this->payload['uuid'].'/approve', ['review_token' => $token])->assertUnprocessable();
    expect($this->bank->fresh()->current_balance)->toBe('1000.00');
});

test('insufficient funds roll back approval as well as payment', function () {
    $this->postJson('/api/expenses', [...$this->payload, 'amount' => 1100])->assertCreated();
    simpleExpenseReview($this)->assertUnprocessable();
    expect(Expense::first()->approval_status)->toBe('pending');
    expect(Expense::first()->approved_by)->toBeNull();
    expect(DB::table('account_transactions')->where('module', 'expenses')->count())->toBe(0);
    expect($this->bank->fresh()->current_balance)->toBe('1000.00');
});

test('rejection has no financial effect and an edit resubmits for a new review', function () {
    $this->postJson('/api/expenses', $this->payload)->assertCreated();
    simpleExpenseReview($this, 'reject')->assertOk()->assertJsonPath('data.approval_status', 'rejected');
    expect(DB::table('account_transactions')->where('module', 'expenses')->count())->toBe(0);
    simpleExpenseReview($this)->assertUnprocessable();
    Sanctum::actingAs($this->maker);
    $this->putJson('/api/expenses/'.$this->payload['uuid'], [...$this->payload, 'amount' => 90])->assertOk()->assertJsonPath('data.approval_status', 'pending');
    simpleExpenseReview($this)->assertOk();
    expect($this->bank->fresh()->current_balance)->toBe('910.00');
});

test('an expense without server evidence is visible but cannot be paid', function () {
    $this->postJson('/api/expenses', [...$this->payload, 'evidence_uuids' => []])->assertCreated();
    simpleExpenseReview($this)->assertUnprocessable();
    expect(Expense::first()->approval_status)->toBe('pending');
});

test('a maker cannot attach another users supporting document', function () {
    $file = app(AccountingEvidenceService::class)->upload((string) Str::uuid(), UploadedFile::fake()->createWithContent('other.txt', 'Other user receipt'), $this->reviewer->id);
    $this->postJson('/api/expenses', [...$this->payload, 'evidence_uuids' => [$file->uuid]])->assertUnprocessable();
    expect(Expense::count())->toBe(0);
});

test('approval endpoints enforce reviewer permission', function () {
    $this->postJson('/api/expenses', $this->payload)->assertCreated();
    $token = app(ExpenseApprovalService::class)->token(Expense::first());
    $this->postJson('/api/accounting/expense-requests/'.$this->payload['uuid'].'/approve', ['review_token' => $token])->assertForbidden();
});

test('paid expense cannot be edited or deleted', function () {
    $this->postJson('/api/expenses', $this->payload)->assertCreated();
    simpleExpenseReview($this)->assertOk();
    Sanctum::actingAs($this->maker);
    $this->putJson('/api/expenses/'.$this->payload['uuid'], [...$this->payload, 'amount' => 50])->assertUnprocessable();
    $this->deleteJson('/api/expenses/'.$this->payload['uuid'])->assertUnprocessable();
    expect($this->bank->fresh()->current_balance)->toBe('900.00');
});

test('offline expense sync submits the same review record and retries once', function () {
    $item = ['entity' => 'expenses', 'uuid' => $this->payload['uuid'], 'action' => 'create', 'payload' => $this->payload, 'idempotency_key' => 'expense-sync-'.Str::uuid()];
    $this->postJson('/api/sync/push', $item)->assertOk();
    $this->postJson('/api/sync/push', $item)->assertOk();
    expect(Expense::count())->toBe(1);
    expect(DB::table('notifications')->count())->toBe(1);
    expect(DB::table('account_transactions')->where('module', 'expenses')->count())->toBe(0);
    simpleExpenseReview($this)->assertOk();
});

test('category mapping controls expense ledger and cannot select a bank ledger', function () {
    $this->putJson('/api/expense-categories/'.$this->category->uuid, ['name' => $this->category->name, 'ledger_account_code' => '1110'])->assertUnprocessable();
    $this->postJson('/api/expenses', $this->payload)->assertCreated();
    simpleExpenseReview($this)->assertOk();
    $accountId = DB::table('ledger_accounts')->where('code', '5600')->value('id');
    expect(DB::table('journal_lines')->where('ledger_account_id', $accountId)->sum('debit'))->toEqual(100);
});

test('generic accounting requests approve and process in one atomic action', function () {
    $project = DB::table('projects')->insertGetId(['name' => 'QA Project']);
    $data = ['uuid' => (string) Str::uuid(), 'kind' => 'project_cost', 'entry_date' => now()->toDateString(), 'reference' => 'QA-COST', 'description' => 'Reviewed cost', 'evidence_uuid' => $this->evidence->uuid, 'payload' => ['project_id' => $project, 'amount_usd' => 50]];
    $this->postJson('/api/accounting/operations', $data)->assertCreated();
    Sanctum::actingAs($this->reviewer);
    $url = '/api/accounting/operations/'.$data['uuid'].'/approve-and-process';
    $this->postJson($url)->assertOk()->assertJsonPath('data.status', 'posted');
    $this->postJson($url)->assertOk();
    expect(DB::table('journal_entries')->where('source_type', 'project_cost')->count())->toBe(1);
    expect($this->bank->fresh()->current_balance)->toBe('1000.00');
});

test('a failed generic process does not leave an approved request', function () {
    $data = ['uuid' => (string) Str::uuid(), 'kind' => 'opening_inventory', 'entry_date' => now()->toDateString(), 'reference' => 'QA-INVALID', 'description' => 'Missing stock', 'evidence_uuid' => $this->evidence->uuid, 'payload' => ['amount_usd' => 100, 'warehouse_id' => 1, 'material_id' => 1]];
    $operation = app(AccountingOperationsService::class)->draft($data, $this->maker->id);
    Sanctum::actingAs($this->reviewer);
    $this->postJson('/api/accounting/operations/'.$operation->uuid.'/approve-and-process')->assertUnprocessable();
    expect(DB::table('accounting_operations')->where('uuid', $operation->uuid)->value('status'))->toBe('draft');
});

test('closed accounting period rolls back expense approval and payment', function () {
    $this->postJson('/api/expenses', $this->payload)->assertCreated();
    DB::table('accounting_periods')->update(['status' => 'closed']);
    simpleExpenseReview($this)->assertUnprocessable();
    expect(Expense::first()->approval_status)->toBe('pending');
    expect(Expense::first()->approved_by)->toBeNull();
    expect(DB::table('account_transactions')->where('module', 'expenses')->count())->toBe(0);
    expect($this->bank->fresh()->current_balance)->toBe('1000.00');
});

test('changing category ledger invalidates an already opened review', function () {
    $this->postJson('/api/expenses', $this->payload)->assertCreated();
    $token = app(ExpenseApprovalService::class)->token(Expense::first());
    $this->category->update(['ledger_account_code' => '5900']);
    Sanctum::actingAs($this->reviewer);
    $this->postJson('/api/accounting/expense-requests/'.$this->payload['uuid'].'/approve', ['review_token' => $token])->assertUnprocessable();
    expect(DB::table('account_transactions')->where('module', 'expenses')->count())->toBe(0);
});

test('all expense documents can be downloaded by the reviewer on another device', function () {
    $second = app(AccountingEvidenceService::class)->upload((string) Str::uuid(), UploadedFile::fake()->createWithContent('second.txt', 'Second receipt'), $this->maker->id);
    $this->postJson('/api/expenses', [...$this->payload, 'evidence_uuids' => [$this->evidence->uuid, $second->uuid]])->assertCreated()->assertJsonCount(2, 'data.evidence_files');
    Sanctum::actingAs($this->reviewer);
    $this->getJson('/api/accounting/workspace')->assertJsonCount(2, 'data.expense_requests.0.evidence_uuids');
    $this->get('/api/accounting/evidence/'.$this->evidence->uuid)->assertOk()->assertDownload('receipt.txt');
    $this->get('/api/accounting/evidence/'.$second->uuid)->assertOk()->assertDownload('second.txt');
    simpleExpenseReview($this)->assertOk();
});

test('requester receives one completion notification even when approval is retried', function () {
    $this->postJson('/api/expenses', $this->payload)->assertCreated();
    simpleExpenseReview($this)->assertOk();
    simpleExpenseReview($this)->assertOk();
    $notifications = DB::table('notifications')->where('notifiable_id', $this->maker->id)->get();
    expect($notifications)->toHaveCount(1);
    expect(json_decode($notifications->first()->data, true)['title'])->toBe('Expense approved and processed');
});

test('old payloads do not clear newly attached server evidence or category mapping', function () {
    $this->postJson('/api/expenses', $this->payload)->assertCreated();
    $oldPayload = $this->payload;
    unset($oldPayload['evidence_uuids']);
    $this->putJson('/api/expenses/'.$this->payload['uuid'], [...$oldPayload, 'amount' => 80])->assertOk()->assertJsonPath('data.evidence_uuids.0', $this->evidence->uuid);
    $this->putJson('/api/expense-categories/'.$this->category->uuid, ['name' => $this->category->name])->assertOk();
    expect($this->category->fresh()->ledger_account_code)->toBe('5600');
    simpleExpenseReview($this)->assertOk();
});

test('generic processing requires its supporting file to still be available', function () {
    $project = DB::table('projects')->insertGetId(['name' => 'QA Document Project']);
    $data = ['uuid' => (string) Str::uuid(), 'kind' => 'project_cost', 'entry_date' => now()->toDateString(), 'reference' => 'QA-MISSING-PROOF', 'description' => 'Evidence must survive review', 'evidence_uuid' => $this->evidence->uuid, 'payload' => ['project_id' => $project, 'amount_usd' => 50]];
    $this->postJson('/api/accounting/operations', $data)->assertCreated();
    Storage::disk('local')->delete($this->evidence->file_path);
    Sanctum::actingAs($this->reviewer);
    $this->postJson('/api/accounting/operations/'.$data['uuid'].'/approve-and-process')->assertUnprocessable();
    expect(DB::table('accounting_operations')->where('uuid', $data['uuid'])->value('status'))->toBe('draft');
    expect(DB::table('journal_entries')->where('source_type', 'project_cost')->count())->toBe(0);
});
