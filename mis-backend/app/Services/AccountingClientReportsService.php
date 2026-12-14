<?php

namespace App\Services;

use App\Models\ApartmentSale;
use App\Support\AccountingMoney as Money;
use Illuminate\Support\Facades\DB;

class AccountingClientReportsService
{
    private const COSTS = ['land', 'design', 'construction', 'cement', 'steel', 'materials', 'labor', 'subcontractors', 'equipment', 'marketing', 'utilities', 'municipality', 'other'];

    private function scoped($query, array $scope, string $alias = 'l')
    {
        foreach (['project_id', 'township_id', 'phase', 'block_name', 'building'] as $field) {
            if (isset($scope[$field]) && $scope[$field] !== '') {
                $query->where($alias.'.'.$field, $scope[$field]);
            }
        }

        return $query;
    }

    public function report(string $from, string $to, array $scope): array
    {
        $base = DB::table('journal_lines as l')->join('journal_entries as j', 'j.id', '=', 'l.journal_entry_id')
            ->join('ledger_accounts as a', 'a.id', '=', 'l.ledger_account_id')->where('j.status', 'posted')->where('j.entry_date', '<=', $to);
        $all = $this->scoped($base, $scope)->get(['l.*', 'a.code', 'a.type', 'a.name', 'a.payment_account_id', 'j.entry_date', 'j.source_type', 'j.source_reference', 'j.description as source_description']);
        $range = $all->filter(fn ($row) => $row->entry_date >= $from);
        $cash = $range->filter(fn ($row) => $row->payment_account_id && $row->source_type !== 'opening_balance');
        $banks = DB::table('accounts')->whereNull('deleted_at')->where('status', 'active')->get(['id', 'name', 'currency', 'bank_name', 'current_balance'])->map(function ($bank) use ($all) {
            $lines = $all->where('payment_account_id', $bank->id);

            return [...(array) $bank, 'book_balance_usd' => Money::decimal($lines->sum(fn ($r) => Money::cents($r->debit) - Money::cents($r->credit)))];
        });
        $categories = array_fill_keys(self::COSTS, 0);
        foreach ($all as $row) {
            if (! $row->project_id || $row->source_type === 'fiscal_close') {
                continue;
            }
            $isCost = $row->type === 'expense' && $row->code !== '5100'
                || $row->code === '1500' && in_array($row->source_type, ['project_cost', 'contractor_bill', 'material_consumption', 'material_return', 'opening_project_cost'])
                || in_array($row->code, ['1400', '1700']) && $row->source_type !== 'opening_balance';
            if ($isCost) {
                $categories[array_key_exists($row->cost_category ?? '', $categories) ? $row->cost_category : 'other'] += Money::cents($row->debit) - Money::cents($row->credit);
            }
        }
        $revenue = $range->where('type', 'revenue')->where('source_type', '!=', 'fiscal_close')->sum(fn ($r) => Money::cents($r->credit) - Money::cents($r->debit));
        $cogs = $range->where('code', '5100')->where('source_type', '!=', 'fiscal_close')->sum(fn ($r) => Money::cents($r->debit) - Money::cents($r->credit));
        $expenses = $range->where('type', 'expense')->where('source_type', '!=', 'fiscal_close')->sum(fn ($r) => Money::cents($r->debit) - Money::cents($r->credit));
        $receivable = $all->where('code', '1200')->sum(fn ($r) => Money::cents($r->debit) - Money::cents($r->credit));
        $collected = $cash->filter(fn ($r) => in_array($r->source_type, ['installment_payment', 'rental_payment', 'rental_payment_receipt']))->sum(fn ($r) => Money::cents($r->debit) - Money::cents($r->credit));
        $apartments = DB::table('apartments')->whereNull('deleted_at');
        foreach (['project_id', 'township_id', 'phase', 'block_name'] as $field) {
            if (isset($scope[$field]) && $scope[$field] !== '') {
                $apartments->where($field, $scope[$field]);
            }
        }
        if (! empty($scope['building'])) {
            $apartments->where('building_number', $scope['building']);
        }
        $area = (float) $apartments->sum('area_sqm');
        $budgets = $this->scoped(DB::table('project_budgets'), $scope, 'project_budgets')->get();
        $budgetCategories = $budgets->groupBy('cost_category')->map(fn ($rows) => $rows->sum(fn ($r) => Money::cents($r->amount_usd)));
        $costRows = collect($categories)->map(fn ($cost, $category) => ['category' => $category, 'actual_usd' => Money::decimal($cost), 'budget_usd' => Money::decimal($budgetCategories->get($category, 0)), 'variance_usd' => Money::decimal($budgetCategories->get($category, 0) - $cost)])->values();
        $sales = $this->sales($to, $scope);
        $dimensions = DB::table('journal_lines')->whereNotNull('project_id')->distinct()->get(['project_id', 'township_id', 'phase', 'block_name', 'building']);
        $days = $range->pluck('entry_date')->merge($sales->pluck('sale_date')->filter(fn ($date) => $date >= $from))->unique()->sort();
        $daily = $days->map(function ($date) use ($sales, $range) {
            $rows = $range->where('entry_date', $date);
            $movements = $rows->filter(fn ($r) => $r->payment_account_id && $r->source_type !== 'opening_balance');
            $daySales = $sales->filter(fn ($r) => $r['sale_date'] === $date && ! in_array($r['status'], ['pending', 'cancelled', 'terminated', 'defaulted']));

            return ['date' => $date, 'cash_received' => Money::decimal($movements->sum(fn ($r) => Money::cents($r->debit))), 'cash_paid' => Money::decimal($movements->sum(fn ($r) => Money::cents($r->credit))),
                'bank_transactions' => $movements->count(), 'sales' => Money::decimal($daySales->sum(fn ($r) => Money::cents($r['sale_price']))),
                'collections' => Money::decimal($movements->filter(fn ($r) => in_array($r->source_type, ['installment_payment', 'rental_payment', 'rental_payment_receipt']))->sum(fn ($r) => Money::cents($r->debit) - Money::cents($r->credit))),
                'expenses' => Money::decimal($rows->where('type', 'expense')->where('source_type', '!=', 'fiscal_close')->sum(fn ($r) => Money::cents($r->debit) - Money::cents($r->credit)))];
        })->values();
        $unallocated = $all->filter(fn ($r) => $r->project_id && (! $r->phase || ! $r->block_name));

        return ['generated_at' => now()->toISOString(), 'from' => $from, 'to' => $to, 'scope' => $scope, 'dimensions' => $dimensions, 'banks' => $banks, 'sales' => $sales, 'daily' => $daily,
            'cash_transactions' => $cash->values(), 'costs' => $costRows, 'area_sqm' => $area, 'unallocated_lines' => $unallocated->count(),
            'summary' => ['total_cost' => Money::decimal(array_sum($categories)), 'revenue' => Money::decimal($revenue), 'gross_profit' => Money::decimal($revenue - $cogs), 'net_profit' => Money::decimal($revenue - $expenses),
                'cash_collected' => Money::decimal($collected), 'receivable' => Money::decimal($receivable), 'cost_per_sqm' => $area > 0 ? Money::decimal((int) round(array_sum($categories) / $area)) : null,
                'budget' => Money::decimal($budgets->sum(fn ($r) => Money::cents($r->amount_usd))), 'budget_variance' => Money::decimal($budgets->sum(fn ($r) => Money::cents($r->amount_usd)) - array_sum($categories))],
            'monthly' => app(AccountingService::class)->report($from, $to, isset($scope['project_id']) ? (int) $scope['project_id'] : null),
            'cash_flows' => app(AccountingReportingService::class)->cashFlows($from, $to, isset($scope['project_id']) ? (int) $scope['project_id'] : null),
            'project_profitability' => collect(app(AccountingReportingService::class)->projectProfitability($from, $to))->filter(fn ($row) => empty($scope['project_id']) || $row['project_id'] == $scope['project_id'])->values(),
            'aging' => app(AccountingReportingService::class)->aging($to, isset($scope['project_id']) ? (int) $scope['project_id'] : null),
            'pending_approvals' => DB::table('accounting_operations')->where('status', 'draft')->get(['reference', 'kind', 'created_by', 'entry_date'])];
    }

    private function sales(string $to, array $scope)
    {
        $query = ApartmentSale::with(['apartment', 'customer', 'financial'])->whereDate('sale_date', '<=', $to);
        $query->whereHas('apartment', function ($q) use ($scope) {
            foreach (['project_id', 'township_id', 'phase', 'block_name'] as $field) {
                if (isset($scope[$field]) && $scope[$field] !== '') {
                    $q->where($field, $scope[$field]);
                }
            }
            if (! empty($scope['building'])) {
                $q->where('building_number', $scope['building']);
            }
        });

        return $query->get()->map(function ($sale) use ($to) {
            $payments = DB::table('account_transactions')->whereIn('status', ['posted', 'reversed'])->where('metadata->apartment_sale_id', $sale->id)->whereDate('transaction_date', '<=', $to)->get();
            $paid = $payments->sum(fn ($r) => Money::cents($r->amount_usd) * ($r->direction === 'in' ? 1 : -1));
            $company = app(SaleRevenueService::class)->companyTarget($sale);

            return ['id' => $sale->id, 'uuid' => $sale->uuid, 'sale_id' => $sale->sale_id, 'sale_date' => $sale->sale_date?->toDateString(),
                'project_id' => $sale->apartment?->project_id, 'phase' => $sale->apartment?->phase, 'block' => $sale->apartment?->block_name,
                'building' => $sale->apartment?->building_number ?: $sale->apartment?->block_number, 'apartment' => $sale->apartment?->apartment_code, 'unit' => $sale->apartment?->unit_number,
                'customer' => $sale->customer?->name, 'sale_price' => $sale->net_price, 'paid' => Money::decimal($paid), 'remaining' => Money::decimal(max(0, $company - $paid)),
                'company_share' => Money::decimal($company), 'municipality_share' => Money::decimal(Money::cents($sale->net_price) - $company),
                'salesperson' => DB::table('users')->where('id', $sale->salesperson_id ?: $sale->user_id)->value('name'),
                'commission' => $sale->commission_amount, 'status' => $sale->status, 'payment_type' => $sale->payment_type,
                'payments' => $payments->map(fn ($r) => ['date' => $r->transaction_date, 'amount' => $r->amount_usd, 'method' => $r->payment_method, 'direction' => $r->direction])->values()];
        });
    }
}
