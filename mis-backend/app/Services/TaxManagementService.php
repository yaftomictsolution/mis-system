<?php

namespace App\Services;

use App\Models\ApartmentSale;
use App\Models\SalaryPayment;
use App\Support\ApartmentSaleCustomerAmounts;
use Carbon\CarbonImmutable;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Str;
use Illuminate\Validation\ValidationException;

class TaxManagementService
{
    public function __construct(
        private readonly TaxCalculationService $calculator,
        private readonly AccountingService $accounting,
    ) {}

    /** @return array<string, mixed> */
    public function currentSettings(): array
    {
        $row = DB::table('tax_settings')->orderByDesc('version')->first();
        if (! $row) {
            return ['version' => 0, 'is_active' => false, 'effective_from' => null, 'rules' => $this->calculator->defaultRules()];
        }

        return [...(array) $row, 'rules' => json_decode((string) $row->rules, true) ?: $this->calculator->defaultRules()];
    }

    /** @return array<string, mixed>|null */
    public function rulesForDate(string $date): ?array
    {
        if (! Schema::hasTable('tax_settings')) {
            return null;
        }

        $row = DB::table('tax_settings')
            ->whereNotNull('effective_from')
            ->where('effective_from', '<=', $date)
            ->orderByDesc('effective_from')
            ->orderByDesc('version')
            ->first();

        if (! $row || ! $row->is_active) {
            return null;
        }

        return [...(array) $row, 'rules' => json_decode((string) $row->rules, true) ?: $this->calculator->defaultRules()];
    }

    /** @param array<string, mixed> $rules */
    public function saveSettings(array $rules, string $effectiveFrom, bool $active, int $actorId): array
    {
        return DB::transaction(function () use ($rules, $effectiveFrom, $active, $actorId): array {
            DB::table('tax_settings')->orderBy('id')->lockForUpdate()->first();
            $version = (int) DB::table('tax_settings')->max('version') + 1;
            $id = DB::table('tax_settings')->insertGetId([
                'version' => $version,
                'rules' => json_encode($rules, JSON_THROW_ON_ERROR),
                'is_active' => $active,
                'effective_from' => $effectiveFrom,
                'confirmed_by' => $active ? $actorId : null,
                'confirmed_at' => $active ? now() : null,
                'created_at' => now(),
                'updated_at' => now(),
            ]);

            return [...(array) DB::table('tax_settings')->find($id), 'rules' => $rules];
        }, 3);
    }

    public function usdToAfnRate(string $date): float
    {
        $rate = $this->optionalRateForDate($date);
        if (! $rate || (float) $rate <= 1) {
            throw ValidationException::withMessages(['tax' => 'An approved USD to AFN exchange rate effective on or before the tax date is required.']);
        }

        return round((float) $rate, 6);
    }

    /** @return array{tax_afn: float, tax_usd: float, base_afn: float, rate: float, rate_percent: float, year_to_date_afn: float, rules_version: int} */
    public function supplierPaymentCalculation(int $vendorId, string $date, float $grossUsd, ?int $supplierInvoiceId = null): array
    {
        $setting = $this->rulesForDate($date);
        $rate = $setting ? $this->usdToAfnRate($date) : ($this->optionalRateForDate($date) ?? 1.0);
        $baseAfn = round(max(0, $grossUsd) * $rate, 2);
        if (! $setting) {
            return ['tax_afn' => 0, 'tax_usd' => 0, 'base_afn' => $baseAfn, 'rate' => $rate, 'rate_percent' => 0, 'year_to_date_afn' => 0, 'rules_version' => 0];
        }

        $year = $this->fiscalYear($date, $setting['rules']);
        $yearToDate = $supplierInvoiceId
            ? $this->supplierInvoicePurchasesAfn($vendorId, $year, $date, $rate, $setting['rules'])
            : $this->supplierYearToDateAfn($vendorId, $year, $date, $rate, $setting['rules']) + $baseAfn;
        $vendor = DB::table('vendors')->where('id', $vendorId)->first();
        $hasLicense = (bool) ($vendor->has_valid_business_license ?? false)
            && (! $vendor->business_license_expires_at || $vendor->business_license_expires_at >= $date);
        $tax = $this->calculator->supplierWithholding($baseAfn, $yearToDate, $hasLicense, $setting['rules']);
        $percent = $baseAfn > 0 ? round($tax / $baseAfn * 100, 4) : 0;

        return ['tax_afn' => $tax, 'tax_usd' => round($tax / $rate, 2), 'base_afn' => $baseAfn, 'rate' => $rate,
            'rate_percent' => $percent, 'year_to_date_afn' => $yearToDate, 'rules_version' => (int) $setting['version']];
    }

    /** @param array<string, mixed> $calculation */
    public function recordSupplierPayment(object $payment, object $invoice, array $calculation, ?int $journalEntryId): void
    {
        $setting = $this->rulesForDate((string) $payment->payment_date);
        if (! $setting) {
            return;
        }
        $vendorId = (int) $invoice->vendor_id;
        $year = $this->fiscalYear((string) $payment->payment_date, $setting['rules']);
        $this->storeAssessment([
            'tax_type' => 'purchase_withholding', 'source_module' => 'supplier_invoice_payments', 'source_id' => (int) $payment->id,
            'source_uuid' => (string) $payment->uuid, 'reference' => (string) $payment->document_reference,
            'fiscal_year' => $year, 'tax_date' => substr((string) $payment->payment_date, 0, 10),
            'taxable_base_afn' => (float) $calculation['base_afn'], 'taxable_base_usd' => (float) $payment->amount_usd,
            'rate_percent' => (float) $calculation['rate_percent'], 'tax_amount_afn' => (float) $calculation['tax_afn'],
            'tax_amount_usd' => (float) $calculation['tax_usd'], 'status' => (float) $calculation['tax_afn'] > 0 ? 'payable' : 'exempt',
            'vendor_id' => $vendorId, 'project_id' => $invoice->project_id ? (int) $invoice->project_id : null,
            'journal_entry_id' => $journalEntryId,
            'calculation_snapshot' => ['rules_version' => (int) $calculation['rules_version'], 'usd_to_afn_rate' => (float) $calculation['rate'],
                'annual_supplier_purchases_afn' => (float) $calculation['year_to_date_afn'], 'gross_payment_afn' => (float) $calculation['base_afn']],
        ]);
    }

    /** @return array{tax_afn: float, tax_usd: float, base_afn: float, rate: float, rate_percent: float, rules_version: int} */
    public function rentalReceiptCalculation(string $date, float $grossUsd, float $monthlyRentUsd, bool $applicable): array
    {
        $setting = $this->rulesForDate($date);
        $rate = $setting && $applicable ? $this->usdToAfnRate($date) : ($this->optionalRateForDate($date) ?? 1.0);
        $baseAfn = round(max(0, $grossUsd) * $rate, 2);
        if (! $setting || ! $applicable || $monthlyRentUsd <= 0) {
            return ['tax_afn' => 0, 'tax_usd' => 0, 'base_afn' => $baseAfn, 'rate' => $rate, 'rate_percent' => 0, 'rules_version' => $setting ? (int) $setting['version'] : 0];
        }

        $monthlyRentAfn = $monthlyRentUsd * $rate;
        $monthlyTaxAfn = $this->calculator->rentalWithholding($monthlyRentAfn, $setting['rules']);
        $taxAfn = round($monthlyTaxAfn * max(0, $grossUsd) / $monthlyRentUsd, 2);

        return ['tax_afn' => $taxAfn, 'tax_usd' => round($taxAfn / $rate, 2), 'base_afn' => $baseAfn,
            'rate' => $rate, 'rate_percent' => $baseAfn > 0 ? round($taxAfn / $baseAfn * 100, 4) : 0,
            'rules_version' => (int) $setting['version']];
    }

    /** @param array<string, mixed> $calculation */
    public function recordRentalReceipt(object $receipt, object $rental, array $calculation, ?int $journalEntryId): void
    {
        if ((float) $calculation['tax_afn'] <= 0) {
            return;
        }

        $setting = $this->rulesForDate(substr((string) $receipt->payment_date, 0, 10));
        $date = substr((string) $receipt->payment_date, 0, 10);
        $this->storeAssessment([
            'tax_type' => 'rental_withholding', 'source_module' => 'rental_payment_receipts', 'source_id' => (int) $receipt->id,
            'source_uuid' => (string) $receipt->uuid, 'reference' => (string) $receipt->receipt_no,
            'fiscal_year' => $setting ? $this->fiscalYear($date, $setting['rules']) : substr($date, 0, 4), 'tax_date' => $date,
            'taxable_base_afn' => (float) $calculation['base_afn'], 'taxable_base_usd' => (float) $receipt->amount,
            'rate_percent' => (float) $calculation['rate_percent'], 'tax_amount_afn' => (float) $calculation['tax_afn'],
            'tax_amount_usd' => (float) $calculation['tax_usd'], 'status' => 'withheld_credit',
            'project_id' => null, 'journal_entry_id' => $journalEntryId,
            'calculation_snapshot' => ['rules_version' => (int) $calculation['rules_version'], 'usd_to_afn_rate' => (float) $calculation['rate'],
                'monthly_rent_usd' => (float) $rental->monthly_rent, 'tenant_id' => (int) $rental->tenant_id],
        ]);
    }

    /** @return array{tax_amount: float, tax_afn: float, tax_usd: float, rate_percent: float, rate: float, rules_version: int} */
    public function salaryWithholdingCalculation(float $gross, string $currency, string $date): array
    {
        $setting = $this->rulesForDate($date);
        $currency = strtoupper($currency);
        $rate = $this->usdToAfnRate($date);
        $grossAfn = $currency === 'AFN' ? $gross : $gross * $rate;
        $taxAfn = $setting ? $this->calculator->salaryWithholding($grossAfn, $setting['rules']) : 0;
        $taxAmount = $currency === 'AFN' ? $taxAfn : $taxAfn / $rate;

        return ['tax_amount' => round($taxAmount, 2), 'tax_afn' => round($taxAfn, 2), 'tax_usd' => round($taxAfn / $rate, 2),
            'rate_percent' => $grossAfn > 0 ? round($taxAfn / $grossAfn * 100, 4) : 0,
            'rate' => $rate, 'rules_version' => $setting ? (int) $setting['version'] : 0];
    }

    public function recordSalaryPayment(SalaryPayment $payment): void
    {
        if ($payment->status !== 'paid' || (float) $payment->tax_deducted_usd <= 0) {
            return;
        }
        $date = $payment->paid_at?->toDateString() ?: now()->toDateString();
        $setting = $this->rulesForDate($date);
        if (! $setting) {
            return;
        }
        $storedRate = (float) ($payment->salary_exchange_rate_snapshot ?? 0);
        $rate = $storedRate > 1 ? $storedRate : $this->usdToAfnRate($date);
        $grossAfn = strtoupper((string) $payment->salary_currency_code) === 'AFN'
            ? (float) $payment->gross_salary
            : (float) $payment->gross_salary_usd * $rate;
        $taxAfn = strtoupper((string) $payment->salary_currency_code) === 'AFN'
            ? (float) $payment->tax_deducted
            : (float) $payment->tax_deducted_usd * $rate;
        $transaction = $payment->account_transaction_id ? DB::table('account_transactions')->find($payment->account_transaction_id) : null;
        $journalId = $transaction ? DB::table('journal_entries')->where('source_key', 'cash:'.$transaction->uuid)->value('id') : null;

        $this->storeAssessment([
            'tax_type' => 'salary_withholding', 'source_module' => 'salary_payments', 'source_id' => (int) $payment->id,
            'source_uuid' => (string) $payment->uuid, 'reference' => (string) $payment->period,
            'fiscal_year' => $this->fiscalYear($date, $setting['rules']), 'tax_date' => $date,
            'taxable_base_afn' => round($grossAfn, 2), 'taxable_base_usd' => (float) $payment->gross_salary_usd,
            'rate_percent' => $grossAfn > 0 ? round($taxAfn / $grossAfn * 100, 4) : 0,
            'tax_amount_afn' => round($taxAfn, 2), 'tax_amount_usd' => (float) $payment->tax_deducted_usd,
            'status' => 'payable', 'journal_entry_id' => $journalId,
            'calculation_snapshot' => ['rules_version' => (int) $setting['version'], 'usd_to_afn_rate' => $rate, 'gross_salary_afn' => round($grossAfn, 2)],
        ]);
    }

    public function recognizeSaleBrt(ApartmentSale $sale, float $taxableSalesUsd, string $date, ?int $actorId): void
    {
        $setting = $this->rulesForDate($date);
        if (! $setting || $taxableSalesUsd <= 0) {
            return;
        }
        $rate = $this->usdToAfnRate($date);
        $baseAfn = round($taxableSalesUsd * $rate, 2);
        $taxAfn = $this->calculator->brt($baseAfn, $setting['rules']);
        if ($taxAfn <= 0) {
            return;
        }
        $dimensions = app(SaleRevenueService::class)->dimensions($sale);
        $journal = $this->accounting->automatic('tax:brt:'.$sale->uuid, $date, $sale->sale_id ?: $sale->uuid,
            'Business receipts tax on total apartment sale revenue', [
                ['ledger_account_id' => $this->accounting->accountId('5960'), 'debit' => round($taxAfn / $rate, 2), ...$dimensions],
                ['ledger_account_id' => $this->accounting->accountId('2500'), 'credit' => round($taxAfn / $rate, 2), ...$dimensions],
            ], $actorId, 'business_receipts_tax');

        $this->storeAssessment([
            'tax_type' => 'brt', 'source_module' => 'apartment_sales', 'source_id' => (int) $sale->id,
            'source_uuid' => (string) $sale->uuid, 'reference' => (string) ($sale->sale_id ?: $sale->uuid),
            'fiscal_year' => $this->fiscalYear($date, $setting['rules']), 'tax_date' => $date,
            'taxable_base_afn' => $baseAfn, 'taxable_base_usd' => round($taxableSalesUsd, 2),
            'rate_percent' => (float) $setting['rules']['brt']['rate_percent'], 'tax_amount_afn' => $taxAfn,
            'tax_amount_usd' => round($taxAfn / $rate, 2), 'status' => 'payable',
            'project_id' => $sale->apartment?->project_id, 'journal_entry_id' => $journal->id,
            'calculation_snapshot' => ['rules_version' => (int) $setting['version'], 'usd_to_afn_rate' => $rate, 'basis' => 'total_net_sale_revenue_at_key_handover'],
        ]);
    }

    /** @return array<int, array<string, mixed>> */
    public function missingSaleBrt(string $from, string $to, ?int $projectId = null): array
    {
        $sales = ApartmentSale::query()->with('apartment')
            ->where('key_handover_status', 'handed_over')
            ->whereNotNull('key_handover_at')->whereNotNull('revenue_recognized_at')->whereNotNull('revenue_journal_id')
            ->whereNull('accounting_cancelled_at')
            ->whereNotIn('status', ['cancelled', 'terminated', 'defaulted'])
            ->whereBetween('revenue_recognized_at', [$from.' 00:00:00', $to.' 23:59:59'])
            ->when($projectId, fn ($builder) => $builder->whereHas('apartment', fn ($apartments) => $apartments->where('project_id', $projectId)))
            ->orderByDesc('revenue_recognized_at')->get();

        return $sales->filter(fn (ApartmentSale $sale): bool => ! DB::table('tax_assessments')
            ->where('tax_type', 'brt')->where('source_module', 'apartment_sales')->where('source_uuid', $sale->uuid)->exists())
            ->map(function (ApartmentSale $sale): array {
                $date = $sale->revenue_recognized_at?->toDateString() ?: $sale->key_handover_at?->toDateString();
                $resale = $sale->sale_kind === 'resale' || $sale->seller_customer_id;
                $baseUsd = $resale
                    ? round((float) $sale->commission_amount, 2)
                    : ApartmentSaleCustomerAmounts::netPrice($sale);
                $setting = $date ? $this->rulesForDate($date) : null;
                $rules = $setting['rules'] ?? $this->currentSettings()['rules'];
                $rate = $date ? $this->optionalRateForDate($date) : null;
                $ratePercent = (float) ($rules['brt']['rate_percent'] ?? 0);
                $status = ! $setting ? 'tax_rules_inactive' : (! $rate || $rate <= 1 ? 'exchange_rate_missing' : 'ready');

                return [
                    'sale_id' => (int) $sale->id,
                    'reference' => (string) ($sale->sale_id ?: $sale->uuid),
                    'handover_date' => $date,
                    'project' => (string) ($sale->apartment?->project?->name ?? ''),
                    'apartment' => (string) ($sale->apartment?->apartment_number ?? ''),
                    'taxable_base_usd' => round($baseUsd, 2),
                    'rate_percent' => $ratePercent,
                    'estimated_tax_usd' => round($baseUsd * $ratePercent / 100, 2),
                    'status' => $status,
                    'can_assess' => $status === 'ready' && $baseUsd > 0,
                ];
            })->values()->all();
    }

    /** @return array<string, mixed> */
    public function assessMissingSaleBrt(int $saleId, int $actorId): array
    {
        return DB::transaction(function () use ($saleId, $actorId): array {
            $sale = ApartmentSale::query()->with('apartment')->lockForUpdate()->findOrFail($saleId);
            $existing = DB::table('tax_assessments')->where('tax_type', 'brt')
                ->where('source_module', 'apartment_sales')->where('source_uuid', $sale->uuid)->first();
            if ($existing) {
                return [...(array) $existing, 'already_assessed' => true];
            }
            if ($sale->key_handover_status !== 'handed_over' || ! $sale->key_handover_at
                || ! $sale->revenue_recognized_at || ! $sale->revenue_journal_id || ! $sale->approved_at
                || $sale->accounting_cancelled_at || in_array($sale->status, ['cancelled', 'terminated', 'defaulted'], true)) {
                throw ValidationException::withMessages(['sale_id' => 'BRT can only be assessed for an approved, posted, non-cancelled sale after key handover.']);
            }

            $date = $sale->revenue_recognized_at->toDateString();
            if (! $this->rulesForDate($date)) {
                throw ValidationException::withMessages(['sale_id' => 'Tax rules must be active and effective on the handover date before missed BRT can be assessed.']);
            }
            $baseUsd = ($sale->sale_kind === 'resale' || $sale->seller_customer_id)
                ? round((float) $sale->commission_amount, 2)
                : ApartmentSaleCustomerAmounts::netPrice($sale);
            if ($baseUsd <= 0) {
                throw ValidationException::withMessages(['sale_id' => 'This sale has no positive taxable sale value.']);
            }

            $this->recognizeSaleBrt($sale, $baseUsd, $date, $actorId);
            $assessment = DB::table('tax_assessments')->where('tax_type', 'brt')
                ->where('source_module', 'apartment_sales')->where('source_uuid', $sale->uuid)->first();
            if (! $assessment) {
                throw ValidationException::withMessages(['sale_id' => 'The BRT assessment could not be posted. Verify the exchange rate and tax ledger setup.']);
            }

            return [...(array) $assessment, 'already_assessed' => false];
        }, 3);
    }

    /** @return array<string, mixed> */
    public function report(string $from, string $to, ?int $projectId = null): array
    {
        $query = DB::table('tax_assessments')->whereBetween('tax_date', [$from, $to])
            ->when($projectId, fn ($builder) => $builder->where('project_id', $projectId))
            ->orderByDesc('tax_date')->orderByDesc('id');
        $assessments = $query->get();
        $remittances = DB::table('tax_remittances')->whereBetween('payment_date', [$from, $to])->orderByDesc('payment_date')->get();
        $liabilityAssessments = DB::table('tax_assessments')->where('tax_date', '<=', $to)->get(['tax_type', 'tax_amount_afn', 'tax_amount_usd']);
        $liabilityRemittances = DB::table('tax_remittances')->where('payment_date', '<=', $to)->get(['tax_type', 'amount_afn', 'amount_usd']);
        $taxTypes = ['brt', 'purchase_withholding', 'rental_withholding', 'rental_company_tax', 'salary_withholding', 'profit_tax'];
        $totals = [];
        foreach ($taxTypes as $type) {
            $rows = $assessments->where('tax_type', $type);
            $paid = $remittances->where('tax_type', $type)->sum('amount_afn');
            $paidUsd = $remittances->where('tax_type', $type)->sum('amount_usd');
            $assessed = $rows->sum('tax_amount_afn');
            $assessedUsd = $rows->sum('tax_amount_usd');
            $liabilityAssessed = $liabilityAssessments->where('tax_type', $type)->sum('tax_amount_afn');
            $liabilityAssessedUsd = $liabilityAssessments->where('tax_type', $type)->sum('tax_amount_usd');
            $liabilityPaid = $liabilityRemittances->where('tax_type', $type)->sum('amount_afn');
            $liabilityPaidUsd = $liabilityRemittances->where('tax_type', $type)->sum('amount_usd');
            $taxCredit = $type === 'rental_withholding';
            $totals[$type] = ['assessed_afn' => round($assessed, 2), 'remitted_afn' => round((float) $paid, 2),
                'assessed_usd' => round((float) $assessedUsd, 2), 'remitted_usd' => round((float) $paidUsd, 2),
                'outstanding_afn' => $taxCredit ? 0 : round(max(0, (float) $liabilityAssessed - (float) $liabilityPaid), 2),
                'outstanding_usd' => $taxCredit ? 0 : round(max(0, (float) $liabilityAssessedUsd - (float) $liabilityPaidUsd), 2),
                'withheld_credit_afn' => $taxCredit ? round($assessed, 2) : 0,
                'withheld_credit_usd' => $taxCredit ? round((float) $assessedUsd, 2) : 0];
        }

        $accountingReport = $this->accounting->report($from, $to, $projectId);
        $pnlBeforeProfitTax = $this->profitAndLossUsd($from, $to, $projectId);
        $profitBeforeTax = round($pnlBeforeProfitTax['income'] - $pnlBeforeProfitTax['expenses'], 2);
        $profitTaxAssessedUsd = (float) ($totals['profit_tax']['assessed_usd'] ?? 0);
        $settings = $this->currentSettings();
        $settingsDate = (string) ($settings['effective_from'] ?? $to);
        $settings['display_usd_to_afn_rate'] = $this->optionalRateForDate($settingsDate) ?? $this->optionalRateForDate($to);

        return [
            'from' => $from,
            'to' => $to,
            'generated_at' => now()->toISOString(),
            'currency' => 'USD',
            'settings' => $settings,
            'profit_tax_preview' => $this->profitTaxPreview(now()->toDateString()),
            'totals' => $totals,
            'summary' => [
                'assessed_afn' => round($assessments->sum('tax_amount_afn'), 2),
                'remitted_afn' => round($remittances->sum('amount_afn'), 2),
                'tax_payable_afn' => round(collect($totals)->sum('outstanding_afn'), 2),
                'rental_tax_credit_afn' => round($totals['rental_withholding']['withheld_credit_afn'], 2),
                'assessed_usd' => round((float) $assessments->sum('tax_amount_usd'), 2),
                'remitted_usd' => round((float) $remittances->sum('amount_usd'), 2),
                'tax_payable_usd' => round(collect($totals)->sum('outstanding_usd'), 2),
                'rental_tax_credit_usd' => round((float) $totals['rental_withholding']['withheld_credit_usd'], 2),
                'recognized_revenue_usd' => round($pnlBeforeProfitTax['income'], 2),
                'sales_revenue_usd' => round($pnlBeforeProfitTax['sales'], 2),
                'deductible_expenses_usd' => round($pnlBeforeProfitTax['expenses'], 2),
                'profit_before_profit_tax_usd' => $profitBeforeTax,
                'profit_tax_assessed_usd' => round($profitTaxAssessedUsd, 2),
                'profit_after_tax_usd' => round($profitBeforeTax - $profitTaxAssessedUsd, 2),
            ],
            'assessments' => $assessments->map(fn (object $row): array => [...(array) $row,
                'calculation_snapshot' => json_decode((string) $row->calculation_snapshot, true) ?: []])->values(),
            'remittances' => $remittances,
        ];
    }

    /** @return array<string, mixed> */
    public function profitTaxPreview(string $date): array
    {
        $settings = $this->rulesForDate($date);
        if (! $settings) {
            return ['status' => 'rules_inactive'];
        }

        $rate = $this->optionalRateForDate($date);
        if (! $rate) {
            return ['status' => 'exchange_rate_missing'];
        }

        $year = (int) $this->fiscalYear($date, $settings['rules']);
        [$from] = $this->fiscalYearRange($year, $settings['rules']);
        $pnl = $this->profitAndLossUsd($from, $date);
        $previous = DB::table('tax_assessments')->where('tax_type', 'profit_tax')
            ->where('source_uuid', 'profit-tax-'.($year - 1))->first();
        $snapshot = $previous ? (json_decode((string) $previous->calculation_snapshot, true) ?: []) : [];
        $priorLossKnown = isset($snapshot['loss_carryforward_afn']) && is_numeric($snapshot['loss_carryforward_afn']);
        $openingLoss = $priorLossKnown ? max(0, (float) $snapshot['loss_carryforward_afn']) : 0;
        $result = $this->calculator->profitTax(
            $pnl['income'] * $rate, $pnl['expenses'] * $rate, $openingLoss,
            $settings['rules'], $pnl['sales'] * $rate
        );

        return [
            'status' => 'ready', 'fiscal_year' => $year, 'from' => $from, 'to' => $date,
            'usd_to_afn_rate' => $rate, 'rate_percent' => (float) $settings['rules']['profit_tax']['rate_percent'],
            'income_usd' => round($pnl['income'], 2), 'expenses_usd' => round($pnl['expenses'], 2),
            'sales_usd' => round($pnl['sales'], 2), 'profit_before_usd' => round($result['profit_before_tax_afn'] / $rate, 2),
            'opening_loss_usd' => round($openingLoss / $rate, 2), 'loss_used_usd' => round($result['loss_used_afn'] / $rate, 2),
            'estimated_tax_usd' => round($result['tax_afn'] / $rate, 2), 'prior_loss_known' => $priorLossKnown,
        ];
    }

    /** @return array<string, mixed> */
    public function assessProfitTax(int $year, float $openingLoss, int $actorId, string $openingLossCurrency = 'AFN'): array
    {
        $calendar = $this->currentSettings()['rules'];
        [$from, $to] = $this->fiscalYearRange($year, $calendar);
        if ($to > now()->toDateString()) {
            throw ValidationException::withMessages(['fiscal_year' => 'Profit tax can only be finalized after the fiscal year has ended.']);
        }
        if (! $this->isPeriodFullyClosed($from, $to)) {
            throw ValidationException::withMessages(['fiscal_year' => 'Close every accounting period in the fiscal year before finalizing profit tax.']);
        }
        $setting = $this->rulesForDate($to);
        if (! $setting) {
            throw ValidationException::withMessages(['tax' => 'Tax rules must be active for the fiscal year end before profit tax can be assessed.']);
        }
        $existing = DB::table('tax_assessments')->where('tax_type', 'profit_tax')->where('source_uuid', 'profit-tax-'.$year)->first();
        if ($existing) {
            return [...(array) $existing, 'calculation_snapshot' => json_decode((string) $existing->calculation_snapshot, true) ?: []];
        }

        $rate = $this->usdToAfnRate($to);
        $pnl = $this->profitAndLossUsd($from, $to);
        $previousAssessment = DB::table('tax_assessments')
            ->where('tax_type', 'profit_tax')->where('source_uuid', 'profit-tax-'.($year - 1))->first();
        $previousSnapshot = $previousAssessment
            ? (json_decode((string) $previousAssessment->calculation_snapshot, true) ?: [])
            : [];
        $effectiveOpeningLossAfn = array_key_exists('loss_carryforward_afn', $previousSnapshot)
            ? max(0, (float) $previousSnapshot['loss_carryforward_afn'])
            : max(0, $openingLoss) * (strtoupper($openingLossCurrency) === 'USD' ? $rate : 1);
        $result = $this->calculator->profitTax(
            $pnl['income'] * $rate, $pnl['expenses'] * $rate, $effectiveOpeningLossAfn,
            $setting['rules'], $pnl['sales'] * $rate
        );
        $taxUsd = round($result['tax_afn'] / $rate, 2);
        $journal = null;
        if ($taxUsd > 0) {
            $journal = $this->accounting->automatic('tax:profit:'.$year, $to, 'FY'.$year,
                'Profit tax for fiscal year '.$year, [
                    ['ledger_account_id' => $this->accounting->accountId('5970'), 'debit' => $taxUsd],
                    ['ledger_account_id' => $this->accounting->accountId('2500'), 'credit' => $taxUsd],
                ], $actorId, 'profit_tax');
        }

        $row = [
            'tax_type' => 'profit_tax', 'source_module' => 'accounting_periods', 'source_id' => null,
            'source_uuid' => 'profit-tax-'.$year, 'reference' => 'FY'.$year, 'fiscal_year' => (string) $year,
            'tax_date' => $to, 'taxable_base_afn' => $result['taxable_sales_afn'],
            'taxable_base_usd' => round($result['taxable_sales_afn'] / $rate, 2),
            'rate_percent' => (float) $setting['rules']['profit_tax']['rate_percent'],
            'tax_amount_afn' => $result['tax_afn'], 'tax_amount_usd' => $taxUsd,
            'status' => $taxUsd > 0 ? 'payable' : 'assessed', 'project_id' => null,
            'journal_entry_id' => $journal?->id,
            'calculation_snapshot' => ['rules_version' => (int) $setting['version'], 'usd_to_afn_rate' => $rate,
                'income_usd' => round($pnl['income'], 2), 'sales_revenue_usd' => round($pnl['sales'], 2), 'expenses_usd' => round($pnl['expenses'], 2),
                'profit_before_tax_afn' => $result['profit_before_tax_afn'], 'taxable_profit_afn' => $result['taxable_profit_afn'],
                'taxable_sales_afn' => $result['taxable_sales_afn'], 'opening_loss_afn' => round($effectiveOpeningLossAfn, 2),
                'loss_used_afn' => $result['loss_used_afn'], 'loss_carryforward_afn' => $result['loss_carryforward_afn'],
                'opening_loss_usd' => strtoupper($openingLossCurrency) === 'USD' ? round($openingLoss, 2) : round($openingLoss / $rate, 2)],
        ];
        $this->storeAssessment($row);

        return [...$row, 'calculation_snapshot' => $row['calculation_snapshot']];
    }

    /** @return array<string, mixed> */
    public function remit(array $data, int $actorId): array
    {
        return DB::transaction(function () use ($data, $actorId): array {
            $existing = DB::table('tax_remittances')->where('uuid', $data['uuid'])->first();
            if ($existing) {
                return (array) $existing;
            }
            if ($data['tax_type'] === 'rental_withholding') {
                throw ValidationException::withMessages(['tax_type' => 'Rental withholding is a tax credit reported by the tenant, not a company tax payable.']);
            }
            $paymentDate = (string) $data['payment_date'];
            $rate = $this->usdToAfnRate($paymentDate);
            $amountUsd = array_key_exists('amount_usd', $data)
                ? round((float) $data['amount_usd'], 2)
                : round((float) $data['amount_afn'] / $rate, 2);
            $amountAfn = round($amountUsd * $rate, 2);
            $unpaid = $this->outstandingTaxAfn($data['tax_type'], (string) $data['fiscal_year']);
            if ($amountAfn > $unpaid + 0.01) {
                throw ValidationException::withMessages(['amount_usd' => 'Remittance cannot exceed the unpaid tax converted to USD at the payment-date exchange rate.']);
            }
            $posting = app(AccountLedgerService::class)->postModuleTransaction(
                (int) $data['account_id'], $amountUsd, 'USD', 'out', 'accounting', 'tax_remittance',
                (string) $data['uuid'], 'Tax remittance '.$data['tax_type'].' '.$data['fiscal_year'],
                'tax_remittance', $paymentDate, $actorId,
                ['tax_type' => $data['tax_type'], 'fiscal_year' => (string) $data['fiscal_year'], 'tax_remittance_uuid' => (string) $data['uuid']]
            );
            $id = DB::table('tax_remittances')->insertGetId([
                'uuid' => $data['uuid'], 'tax_type' => $data['tax_type'], 'fiscal_year' => (string) $data['fiscal_year'],
                'account_transaction_id' => $posting['transaction']->id, 'amount_afn' => $amountAfn,
                'amount_usd' => $posting['amount_usd'], 'payment_date' => $paymentDate,
                'document_reference' => $data['document_reference'], 'notes' => $data['notes'] ?? null,
                'created_by' => $actorId, 'created_at' => now(), 'updated_at' => now(),
            ]);

            return (array) DB::table('tax_remittances')->find($id);
        }, 3);
    }

    /** @param array<string, mixed> $data */
    private function storeAssessment(array $data): void
    {
        $existing = DB::table('tax_assessments')->where('tax_type', $data['tax_type'])
            ->where('source_module', $data['source_module'])->where('source_uuid', $data['source_uuid'])->first();
        $data['calculation_snapshot'] = json_encode($data['calculation_snapshot'] ?? [], JSON_THROW_ON_ERROR);
        $data['updated_at'] = now();
        if ($existing) {
            DB::table('tax_assessments')->where('id', $existing->id)->update($data);

            return;
        }
        $data['uuid'] = (string) Str::uuid();
        $data['created_at'] = now();
        DB::table('tax_assessments')->insert($data);
    }

    private function supplierYearToDateAfn(int $vendorId, string $fiscalYear, string $beforeDate, float $fallbackRate, array $rules): float
    {
        [$start, $end] = $this->fiscalYearRange((int) $fiscalYear, $rules);
        $payments = DB::table('supplier_invoice_payments as payment')
            ->join('supplier_invoices as invoice', 'invoice.id', '=', 'payment.supplier_invoice_id')
            ->where('invoice.vendor_id', $vendorId)->whereBetween('payment.payment_date', [$start, $end])
            ->where('payment.payment_date', '<=', $beforeDate)
            ->get(['payment.gross_amount_afn', 'payment.amount_usd', 'payment.payment_date', 'payment.usd_to_afn_rate']);
        $total = 0.0;
        foreach ($payments as $payment) {
            $storedAfn = (float) ($payment->gross_amount_afn ?? 0);
            if ($storedAfn > 0) {
                $total += $storedAfn;

                continue;
            }
            $storedRate = (float) ($payment->usd_to_afn_rate ?? 0);
            $rate = $storedRate > 1 ? $storedRate : ($payment->payment_date ? $this->optionalRateForDate((string) $payment->payment_date) : $fallbackRate);
            if (! $rate || $rate <= 1) {
                throw ValidationException::withMessages(['tax' => 'A historical USD to AFN rate is required to calculate this supplier\'s annual purchase threshold.']);
            }
            $total += (float) $payment->amount_usd * $rate;
        }

        return round($total, 2);
    }

    private function supplierInvoicePurchasesAfn(int $vendorId, string $fiscalYear, string $throughDate, float $fallbackRate, array $rules): float
    {
        [$start, $end] = $this->fiscalYearRange((int) $fiscalYear, $rules);
        $invoices = DB::table('supplier_invoices')
            ->where('vendor_id', $vendorId)
            ->whereIn('status', ['approved', 'partial', 'paid'])
            ->whereBetween('invoice_date', [$start, min($end, $throughDate)])
            ->get(['amount_usd', 'invoice_date']);

        $total = 0.0;
        foreach ($invoices as $invoice) {
            $rate = $this->optionalRateForDate((string) $invoice->invoice_date) ?? $fallbackRate;
            if ($rate <= 1) {
                throw ValidationException::withMessages(['tax' => 'An exchange rate is required on each supplier invoice date to calculate annual purchases.']);
            }
            $total += (float) $invoice->amount_usd * $rate;
        }

        return round($total, 2);
    }

    private function fiscalYear(string $date, array $rules): string
    {
        $value = CarbonImmutable::parse($date);
        [$currentYearStart] = $this->fiscalYearRange($value->year, $rules);
        $start = CarbonImmutable::parse($currentYearStart);

        return (string) ($value->lt($start) ? $value->year - 1 : $value->year);
    }

    /** @return array{string, string} The configured fiscal year's inclusive start and end dates. */
    private function fiscalYearRange(int $year, array $rules): array
    {
        $month = max(1, min(12, (int) ($rules['fiscal_calendar']['start_month'] ?? 1)));
        $day = max(1, (int) ($rules['fiscal_calendar']['start_day'] ?? 1));
        $start = CarbonImmutable::create($year, $month, min($day, CarbonImmutable::create($year, $month, 1)->daysInMonth));
        $nextStart = CarbonImmutable::create($year + 1, $month, min($day, CarbonImmutable::create($year + 1, $month, 1)->daysInMonth));

        return [$start->toDateString(), $nextStart->subDay()->toDateString()];
    }

    private function optionalRateForDate(string $date): ?float
    {
        $rate = DB::table('exchange_rates')->where('base_currency', 'USD')->where('quote_currency', 'AFN')
            ->where('rate', '>', 1)->where('effective_date', '<=', $date)->whereNull('deleted_at')
            ->orderByDesc('effective_date')->orderByDesc('id')->value('rate');

        return $rate ? (float) $rate : null;
    }

    /** @return array{income: float, sales: float, expenses: float} */
    private function profitAndLossUsd(string $from, string $to, ?int $projectId = null): array
    {
        $rows = DB::table('journal_lines as line')->join('journal_entries as entry', 'entry.id', '=', 'line.journal_entry_id')
            ->join('ledger_accounts as account', 'account.id', '=', 'line.ledger_account_id')
            ->where('entry.status', 'posted')->where('entry.source_type', '!=', 'fiscal_close')
            ->whereBetween('entry.entry_date', [$from, $to])
            ->when($projectId, fn ($builder) => $builder->where('line.project_id', $projectId))
            ->selectRaw("COALESCE(SUM(CASE WHEN account.type = 'revenue' THEN line.credit - line.debit ELSE 0 END), 0) as income")
            ->selectRaw("COALESCE(SUM(CASE WHEN account.code IN ('4100', '4200', '4400') THEN line.credit - line.debit ELSE 0 END), 0) as sales")
            ->selectRaw("COALESCE(SUM(CASE WHEN account.type = 'expense' AND account.code != '5970' THEN line.debit - line.credit ELSE 0 END), 0) as expenses")
            ->first();

        return ['income' => (float) $rows->income, 'sales' => (float) $rows->sales, 'expenses' => (float) $rows->expenses];
    }

    private function isPeriodFullyClosed(string $from, string $to): bool
    {
        $periods = DB::table('accounting_periods')->where('status', 'closed')->where('start_date', '<=', $to)
            ->where('end_date', '>=', $from)->orderBy('start_date')->get(['start_date', 'end_date']);
        $next = CarbonImmutable::parse($from);
        foreach ($periods as $period) {
            $periodStart = CarbonImmutable::parse($period->start_date);
            $periodEnd = CarbonImmutable::parse($period->end_date);
            if ($periodEnd->lt($next)) {
                continue;
            }
            if ($periodStart->gt($next)) {
                return false;
            }
            $next = $periodEnd->addDay();
            if ($next->gt(CarbonImmutable::parse($to))) {
                return true;
            }
        }

        return false;
    }

    private function outstandingTaxAfn(string $taxType, string $fiscalYear): float
    {
        $assessed = (float) DB::table('tax_assessments')->where('tax_type', $taxType)->where('fiscal_year', $fiscalYear)->sum('tax_amount_afn');
        $paid = (float) DB::table('tax_remittances')->where('tax_type', $taxType)->where('fiscal_year', $fiscalYear)->sum('amount_afn');

        return round(max(0, $assessed - $paid), 2);
    }
}
