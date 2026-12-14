<?php

use App\Http\Requests\StoreTaxRemittanceRequest;
use App\Models\Account;
use App\Models\User;
use App\Services\TaxCalculationService;
use App\Services\TaxManagementService;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Validator;
use Illuminate\Support\Str;
use Illuminate\Validation\ValidationException;

it('includes company rental tax in payable without treating tenant credit as payable', function (): void {
    $this->travelTo(now()->setDate(2026, 12, 12)->setTime(12, 0));
    require base_path('tests/Fixtures/accounting-schema.php');
    $actor = User::create(['uuid' => (string) Str::uuid(), 'name' => 'QA', 'email' => 'rent-tax@example.test',
        'password' => bcrypt('test-only'), 'status' => 'active']);
    DB::table('exchange_rates')->insert(['uuid' => (string) Str::uuid(), 'base_currency' => 'USD', 'quote_currency' => 'AFN',
        'rate' => 64, 'source' => 'manual', 'effective_date' => '2026-01-01', 'is_active' => true,
        'created_at' => now(), 'updated_at' => now()]);
    app(TaxManagementService::class)->saveSettings(app(TaxCalculationService::class)->defaultRules(), '2026-01-01', true, $actor->id);
    foreach (['rental_company_tax' => 'payable', 'rental_withholding' => 'withheld_credit'] as $type => $status) {
        DB::table('tax_assessments')->insert(['uuid' => (string) Str::uuid(), 'tax_type' => $type,
            'source_module' => 'qa', 'source_uuid' => (string) Str::uuid(), 'fiscal_year' => '2026', 'tax_date' => '2026-12-12',
            'taxable_base_afn' => 19200, 'taxable_base_usd' => 300, 'rate_percent' => 10,
            'tax_amount_afn' => 1920, 'tax_amount_usd' => 30, 'status' => $status, 'created_at' => now(), 'updated_at' => now()]);
    }
    $report = app(TaxManagementService::class)->report('2026-01-01', '2026-12-31');
    expect($report['totals']['rental_company_tax']['outstanding_afn'])->toBe(1920.0)
        ->and($report['totals']['rental_withholding']['outstanding_afn'])->toBe(0)
        ->and($report['summary']['tax_payable_afn'])->toBe(1920.0)
        ->and($report['summary']['rental_tax_credit_afn'])->toBe(1920.0);

    $rule = (new StoreTaxRemittanceRequest())->rules()['tax_type'];
    expect(Validator::make(['tax_type' => 'rental_company_tax'], ['tax_type' => $rule])->passes())->toBeTrue()
        ->and(Validator::make(['tax_type' => 'rental_withholding'], ['tax_type' => $rule])->fails())->toBeTrue();

    $account = Account::create(['uuid' => (string) Str::uuid(), 'name' => 'QA rental tax payment', 'account_type' => 'cash',
        'currency' => 'USD', 'opening_balance' => 100, 'current_balance' => 100, 'status' => 'active']);
    $payment = ['uuid' => (string) Str::uuid(), 'tax_type' => 'rental_company_tax', 'fiscal_year' => '2026',
        'account_id' => $account->id, 'amount_usd' => 30, 'amount_afn' => 1920, 'payment_date' => '2026-12-12',
        'document_reference' => 'QA-ONLY-RENTAL-TAX'];
    $taxes = app(TaxManagementService::class);
    $partial = [...$payment, 'uuid' => (string) Str::uuid(), 'amount_usd' => 10, 'amount_afn' => 640];
    $first = $taxes->remit($partial, $actor->id);
    $retry = $taxes->remit($partial, $actor->id);
    $afterPartial = $taxes->report('2026-01-01', '2026-12-31');
    expect($retry['id'])->toBe($first['id'])
        ->and((float) $account->fresh()->current_balance)->toBe(90.0)
        ->and($afterPartial['summary']['tax_payable_afn'])->toBe(1280.0);
    expect(fn () => $taxes->remit($payment, $actor->id))->toThrow(ValidationException::class);
    expect(fn () => $taxes->remit([...$payment, 'tax_type' => 'rental_withholding'], $actor->id))
        ->toThrow(ValidationException::class);
    $taxes->remit([...$payment, 'amount_usd' => 20, 'amount_afn' => 1280], $actor->id);
    $report = $taxes->report('2026-01-01', '2026-12-31');
    expect((float) $account->fresh()->current_balance)->toBe(70.0)
        ->and(DB::table('tax_remittances')->count())->toBe(2)
        ->and($report['summary']['tax_payable_afn'])->toBe(0.0)
        ->and($report['totals']['rental_company_tax']['outstanding_afn'])->toBe(0.0)
        ->and($report['totals']['rental_withholding']['withheld_credit_afn'])->toBe(1920.0);
});
