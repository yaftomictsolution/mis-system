<?php

namespace App\Services;

class TaxCalculationService
{
    /** @return array<string, mixed> */
    public function defaultRules(): array
    {
        return [
            'version' => 1,
            'fiscal_calendar' => ['start_month' => 1, 'start_day' => 1],
            'brt' => ['rate_percent' => 4, 'basis' => 'net_apartment_sales_at_handover'],
            'purchase_withholding' => [
                'annual_threshold_afn' => 500000,
                'licensed_rate_percent' => 2,
                'unlicensed_rate_percent' => 7,
                'basis' => 'approved_supplier_invoices_in_fiscal_year',
                'trigger' => 'withhold_on_current_payment_when_year_total_reaches_threshold',
            ],
            'rental_withholding' => [
                'exempt_through_afn' => 999,
                'middle_from_afn' => 10000,
                'middle_limit_afn' => 100000,
                'middle_rate_percent' => 10,
                'upper_rate_percent' => 15,
                'upper_fixed_afn' => 10000,
                'upper_threshold_afn' => 100000,
                'upper_basis' => 'fixed_plus_marginal_above_threshold',
            ],
            'salary_withholding' => [
                'exempt_through_afn' => 10000,
                'second_limit_afn' => 12500,
                'second_rate_percent' => 2,
                'third_limit_afn' => 100000,
                'third_fixed_afn' => 50,
                'third_rate_percent' => 10,
                'top_fixed_afn' => 8800,
                'top_rate_percent' => 20,
                'basis' => 'progressive_monthly_gross_salary',
            ],
            'profit_tax' => [
                'rate_percent' => 10,
                'basis' => 'total_sales_revenue_when_profitable_after_loss_carryforward',
                'loss_carryforward' => true,
            ],
        ];
    }

    public function brt(float $taxableSalesAfn, array $rules): float
    {
        return $this->money(max(0, $taxableSalesAfn) * (float) $rules['brt']['rate_percent'] / 100);
    }

    public function supplierWithholding(float $paymentAfn, float $annualPurchasesAfn, bool $hasValidLicense, array $rules): float
    {
        $threshold = (float) $rules['purchase_withholding']['annual_threshold_afn'];
        if ($paymentAfn <= 0 || $annualPurchasesAfn < $threshold) {
            return 0;
        }

        $rate = $hasValidLicense
            ? (float) $rules['purchase_withholding']['licensed_rate_percent']
            : (float) $rules['purchase_withholding']['unlicensed_rate_percent'];

        return $this->money($paymentAfn * $rate / 100);
    }

    public function rentalWithholding(float $monthlyRentAfn, array $rules): float
    {
        $rent = max(0, $monthlyRentAfn);
        $config = $rules['rental_withholding'];
        if ($rent <= (float) $config['exempt_through_afn'] || $rent < (float) $config['middle_from_afn']) {
            return 0;
        }
        if ($rent <= (float) $config['middle_limit_afn']) {
            return $this->money($rent * (float) $config['middle_rate_percent'] / 100);
        }

        return $this->money((float) $config['upper_fixed_afn']
            + ($rent - (float) $config['upper_threshold_afn']) * (float) $config['upper_rate_percent'] / 100);
    }

    public function salaryWithholding(float $monthlyGrossAfn, array $rules): float
    {
        $salary = max(0, $monthlyGrossAfn);
        $config = $rules['salary_withholding'];
        $exempt = (float) $config['exempt_through_afn'];
        $secondLimit = (float) $config['second_limit_afn'];
        $thirdLimit = (float) $config['third_limit_afn'];

        if ($salary <= $exempt) {
            return 0;
        }
        if ($salary <= $secondLimit) {
            return $this->money(($salary - $exempt) * (float) $config['second_rate_percent'] / 100);
        }
        if ($salary <= $thirdLimit) {
            return $this->money((float) $config['third_fixed_afn'] + ($salary - $secondLimit) * (float) $config['third_rate_percent'] / 100);
        }

        return $this->money((float) $config['top_fixed_afn'] + ($salary - $thirdLimit) * (float) $config['top_rate_percent'] / 100);
    }

    public function profitTax(float $incomeAfn, float $allowableExpensesAfn, float $lossCarryforwardAfn, array $rules, ?float $salesRevenueAfn = null): array
    {
        $profitBeforeLoss = $incomeAfn - $allowableExpensesAfn;
        $lossUsed = min(max(0, $profitBeforeLoss), max(0, $lossCarryforwardAfn));
        $taxableProfit = max(0, $profitBeforeLoss - $lossUsed);
        $newLoss = max(0, -$profitBeforeLoss) + max(0, $lossCarryforwardAfn - $lossUsed);
        $taxableSales = $taxableProfit > 0 ? max(0, $salesRevenueAfn ?? $incomeAfn) : 0;

        return [
            'profit_before_tax_afn' => $this->money($profitBeforeLoss),
            'loss_used_afn' => $this->money($lossUsed),
            'taxable_profit_afn' => $this->money($taxableProfit),
            'taxable_sales_afn' => $this->money($taxableSales),
            'loss_carryforward_afn' => $this->money($newLoss),
            'tax_afn' => $this->money($taxableSales * (float) $rules['profit_tax']['rate_percent'] / 100),
        ];
    }

    private function money(float $amount): float
    {
        return round($amount + 0.00000001, 2);
    }
}
