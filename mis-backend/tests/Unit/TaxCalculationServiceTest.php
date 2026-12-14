<?php

use App\Services\TaxCalculationService;

it('calculates business receipts tax at four percent of sales revenue', function (): void {
    $service = new TaxCalculationService;

    expect($service->brt(1000000, $service->defaultRules()))->toBe(40000.0);
});

it('starts supplier withholding when annual purchases reach the threshold', function (): void {
    $service = new TaxCalculationService;
    $rules = $service->defaultRules();

    expect($service->supplierWithholding(100000, 499999, true, $rules))->toBe(0.0)
        ->and($service->supplierWithholding(100000, 500000, true, $rules))->toBe(2000.0)
        ->and($service->supplierWithholding(100000, 500000, false, $rules))->toBe(7000.0);
});

it('calculates rental withholding with a progressive upper band', function (): void {
    $service = new TaxCalculationService;
    $rules = $service->defaultRules();

    expect($service->rentalWithholding(999, $rules))->toBe(0.0)
        ->and($service->rentalWithholding(1000, $rules))->toBe(0.0)
        ->and($service->rentalWithholding(9999, $rules))->toBe(0.0)
        ->and($service->rentalWithholding(10000, $rules))->toBe(1000.0)
        ->and($service->rentalWithholding(99999, $rules))->toBe(9999.9)
        ->and($service->rentalWithholding(100000, $rules))->toBe(10000.0)
        ->and($service->rentalWithholding(120000, $rules))->toBe(13000.0);
});

it('calculates monthly salary withholding progressively in afn', function (): void {
    $service = new TaxCalculationService;
    $rules = $service->defaultRules();

    expect($service->salaryWithholding(10000, $rules))->toBe(0.0)
        ->and($service->salaryWithholding(10001, $rules))->toBe(0.02)
        ->and($service->salaryWithholding(12500, $rules))->toBe(50.0)
        ->and($service->salaryWithholding(12501, $rules))->toBe(50.1)
        ->and($service->salaryWithholding(30000, $rules))->toBe(1800.0)
        ->and($service->salaryWithholding(100000, $rules))->toBe(8800.0)
        ->and($service->salaryWithholding(100001, $rules))->toBe(8800.2)
        ->and($service->salaryWithholding(150000, $rules))->toBe(18800.0);
});

it('applies profit tax after using carried-forward losses', function (): void {
    $service = new TaxCalculationService;
    $rules = $service->defaultRules();

    expect($service->profitTax(1000000, 800000, 50000, $rules))->toBe([
        'profit_before_tax_afn' => 200000.0,
        'loss_used_afn' => 50000.0,
        'taxable_profit_afn' => 150000.0,
        'taxable_sales_afn' => 1000000.0,
        'loss_carryforward_afn' => 0.0,
        'tax_afn' => 100000.0,
    ])->and($service->profitTax(750000, 800000, 50000, $rules))->toBe([
        'profit_before_tax_afn' => -50000.0,
        'loss_used_afn' => 0.0,
        'taxable_profit_afn' => 0.0,
        'taxable_sales_afn' => 0.0,
        'loss_carryforward_afn' => 100000.0,
        'tax_afn' => 0.0,
    ]);
});

it('does not assess sales-based profit tax until profit remains after prior losses', function (): void {
    $service = new TaxCalculationService;

    expect($service->profitTax(1000000, 800000, 250000, $service->defaultRules()))->toBe([
        'profit_before_tax_afn' => 200000.0,
        'loss_used_afn' => 200000.0,
        'taxable_profit_afn' => 0.0,
        'taxable_sales_afn' => 0.0,
        'loss_carryforward_afn' => 50000.0,
        'tax_afn' => 0.0,
    ]);
});
