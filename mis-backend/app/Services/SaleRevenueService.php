<?php

namespace App\Services;

use App\Models\AccountTransaction;
use App\Models\ApartmentSale;
use App\Support\AccountingMoney as Money;
use App\Support\ApartmentSaleCustomerAmounts;
use Illuminate\Support\Facades\DB;

class SaleRevenueService
{
    public function __construct(private readonly AccountingService $ledger) {}

    public function dimensions(ApartmentSale $sale): array
    {
        $apartment = $sale->apartment;

        return ['apartment_sale_id' => $sale->id, 'customer_id' => $sale->customer_id,
            'project_id' => $apartment?->project_id, 'township_id' => $apartment?->township_id,
            'apartment_id' => $sale->apartment_id, 'phase' => $apartment?->phase ?? '',
            'building' => $apartment?->building_number ?? $apartment?->block_number ?? '', 'block_name' => $apartment?->block_name ?? ''];
    }

    public function companyTarget(ApartmentSale $sale): int
    {
        return Money::cents(ApartmentSaleCustomerAmounts::companyShare($sale))
            - Money::cents($sale->financial?->discount_or_contractor_deduction ?? 0);
    }

    public function receivable(ApartmentSale $sale): int
    {
        $lines = DB::table('journal_lines as l')->join('journal_entries as j', 'j.id', '=', 'l.journal_entry_id')
            ->where('j.status', 'posted')->where('l.apartment_sale_id', $sale->id)
            ->where('l.ledger_account_id', $this->ledger->accountId('1200'))->get(['l.debit', 'l.credit']);

        return $lines->sum(fn ($line) => Money::cents($line->debit) - Money::cents($line->credit));
    }

    public function recognize(ApartmentSale $sale, ?int $actor): void
    {
        DB::transaction(function () use ($sale, $actor) {
            DB::table('ledger_accounts')->orderBy('id')->lockForUpdate()->first();
            $sale = ApartmentSale::query()->lockForUpdate()->findOrFail($sale->id);
            if ($sale->revenue_journal_id || $sale->key_handover_status !== 'handed_over') {
                return;
            }
            if (! $sale->approved_at || in_array($sale->status, ['pending', 'cancelled', 'terminated', 'defaulted', 'closed'], true)) {
                $this->ledger->fail('Revenue requires an approved, active sale and key handover.');
            }
            $agency = $sale->sale_kind === 'resale' || $sale->seller_customer_id;
            if ($agency && ! $sale->commission_amount) {
                $this->ledger->fail('Approve the resale commission in Accounting Requests before key handover.');
            }
            $date = $sale->key_handover_at?->toDateString();
            if (! $date) {
                $this->ledger->fail('A dated key handover is required to recognize revenue.');
            }
            $target = $this->companyTarget($sale);
            $revenue = $agency ? Money::cents($sale->commission_amount) : $target;
            if ($revenue <= 0) {
                $this->ledger->fail('The company sale value must be positive before key handover.');
            }
            $advances = 0;
            // Include older posted advances that predate the new party dimensions.
            foreach (AccountTransaction::where('reference_type', 'installment_payment')->where('status', 'posted')
                ->where('metadata->apartment_sale_id', $sale->id)->get() as $transaction) {
                if ($transaction->transaction_date->toDateString() > $date) {
                    $this->ledger->fail('Key handover cannot precede an already recorded customer payment.');
                }
                $entry = DB::table('journal_entries')->where('source_key', 'cash:'.$transaction->uuid)->where('status', 'posted')->first();
                if (! $entry) {
                    $this->ledger->fail('An accountant must import historical customer payments before key handover.');
                }
                foreach (DB::table('journal_lines')->where('journal_entry_id', $entry->id)->where('ledger_account_id', $this->ledger->accountId('2200'))->get() as $line) {
                    $advances += Money::cents($line->credit) - Money::cents($line->debit);
                }
            }
            $paid = Money::cents($sale->installments()->sum('paid_amount'));
            if ($paid !== $advances || $advances < 0 || $advances > $target || $revenue > $target) {
                $this->ledger->fail('Customer receipts must reconcile with posted advances before key handover. Ask an accountant to review this sale.');
            }
            $dimensions = $this->dimensions($sale);
            $lines = [['ledger_account_id' => $this->ledger->accountId($agency ? '4400' : '4100'), 'credit' => Money::decimal($revenue), ...$dimensions]];
            if ($agency && $target > $revenue) {
                $lines[] = ['ledger_account_id' => $this->ledger->accountId('2800'), 'credit' => Money::decimal($target - $revenue), ...$dimensions];
            }
            if ($advances > 0) {
                $lines[] = ['ledger_account_id' => $this->ledger->accountId('2200'), 'debit' => Money::decimal($advances), ...$dimensions];
            }
            if ($target > $advances) {
                $lines[] = ['ledger_account_id' => $this->ledger->accountId('1200'), 'debit' => Money::decimal($target - $advances), ...$dimensions];
            }
            $entry = $this->ledger->automatic('sale-handover:'.$sale->uuid, $date, $sale->sale_id ?: $sale->uuid,
                'Company sale revenue recognized at key handover', $lines, $actor, 'sale_key_handover');
            $sale->forceFill(['revenue_journal_id' => $entry->id, 'revenue_recognized_at' => $sale->key_handover_at,
                'recognized_company_revenue' => Money::decimal($revenue)])->saveQuietly();
            $brtBase = $agency ? $revenue : Money::cents(ApartmentSaleCustomerAmounts::netPrice($sale));
            app(TaxManagementService::class)->recognizeSaleBrt($sale, Money::decimal($brtBase), $date, $actor);
            $this->recognizeCost($sale, $date, $actor);
        });
    }

    public function recognizeCost(ApartmentSale $sale, string $costDate, ?int $actor, ?string $evidenceUuid = null): ?object
    {
        return DB::transaction(function () use ($sale, $costDate, $actor, $evidenceUuid) {
            DB::table('ledger_accounts')->orderBy('id')->lockForUpdate()->first();
            $sale = ApartmentSale::query()->lockForUpdate()->findOrFail($sale->id);
            $apartment = $sale->apartment;
            $cost = Money::cents($apartment?->book_cost_usd ?? 0);
            if (! $sale->revenue_journal_id || $sale->accounting_cancelled_at || $sale->sale_kind === 'resale'
                || $sale->seller_customer_id || ! $apartment?->cost_finalized || $cost <= 0) {
                return null;
            }
            $handoverDate = $sale->revenue_recognized_at?->toDateString();
            if (! $handoverDate) {
                $this->ledger->fail('A dated revenue recognition is required before posting apartment cost of sales.');
            }
            // Late finalization uses its reviewed date, never reopens a closed handover period.
            $date = max($costDate, $handoverDate);
            $dimensions = $this->dimensions($sale);
            $entry = $this->ledger->automatic('sale-cost:'.$sale->uuid, $date, $sale->sale_id ?: $sale->uuid,
                'Finalized apartment cost recognized as cost of sales', [
                    ['ledger_account_id' => $this->ledger->accountId('5100'), 'debit' => Money::decimal($cost), ...$dimensions],
                    ['ledger_account_id' => $this->ledger->accountId('1600'), 'credit' => Money::decimal($cost), ...$dimensions],
                ], $actor, 'sale_cost');
            if ($evidenceUuid) {
                DB::table('journal_entries')->where('id', $entry->id)->whereNull('evidence_uuid')->update(['evidence_uuid' => $evidenceUuid]);
            }

            return $entry;
        });
    }

    public function paymentContext(AccountTransaction $transaction): array
    {
        $saleId = (int) ($transaction->metadata['apartment_sale_id'] ?? 0);
        $sale = $saleId > 0 ? ApartmentSale::withTrashed()->lockForUpdate()->find($saleId) : null;
        if (! $sale) {
            $this->ledger->fail('An installment receipt must reference its sale for accounting.');
        }
        if (! $sale->approved_at || in_array($sale->status, ['pending', 'cancelled', 'terminated', 'defaulted', 'closed'], true)) {
            $this->ledger->fail('An approved, active sale is required before collecting company payments.');
        }
        $recognized = (bool) $sale->revenue_journal_id;
        $backdated = $recognized && $transaction->transaction_date->toDateString() < $sale->revenue_recognized_at->toDateString();
        if ($recognized && Money::cents($transaction->amount_usd) > $this->receivable($sale)) {
            $this->ledger->fail('This customer receipt exceeds the remaining accounting receivable.');
        }

        return ['sale' => $sale, 'offset' => $recognized && ! $backdated ? '1200' : '2200',
            'backdated' => $backdated, 'dimensions' => $this->dimensions($sale)];
    }

    public function settleBackdatedReceipt(AccountTransaction $transaction, array $context): void
    {
        if (! $context['backdated']) {
            return;
        }
        $sale = $context['sale'];
        $amount = Money::decimal(Money::cents($transaction->amount_usd));
        $dimensions = $context['dimensions'];
        $this->ledger->automatic('sale-advance-settlement:'.$transaction->uuid,
            $sale->revenue_recognized_at->toDateString(), $sale->sale_id ?: $sale->uuid,
            'Apply a backdated customer advance to the handed-over sale', [
                ['ledger_account_id' => $this->ledger->accountId('2200'), 'debit' => $amount, ...$dimensions],
                ['ledger_account_id' => $this->ledger->accountId('1200'), 'credit' => $amount, ...$dimensions],
            ], $transaction->created_by_user_id, 'sale_advance_settlement');
    }

    public function status(ApartmentSale $sale): array
    {
        $recognized = (bool) $sale->revenue_journal_id;
        $review = $sale->sale_kind === 'resale' || $sale->seller_customer_id;

        return ['revenue_recognition_status' => $sale->accounting_cancelled_at ? 'cancelled' : ($recognized ? 'recognized' : ($review ? 'accountant_review' : 'awaiting_handover')),
            'recognized_company_revenue' => $recognized && ! $sale->accounting_cancelled_at ? (float) $sale->recognized_company_revenue : 0,
            'revenue_recognized_at' => $sale->revenue_recognized_at?->toISOString(),
            'accounting_receivable' => $recognized ? (float) Money::decimal($this->receivable($sale)) : null];
    }
}
