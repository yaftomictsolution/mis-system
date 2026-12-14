<?php

namespace App\Services;

use App\Models\Expense;
use App\Support\AccountingMoney as Money;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;

class AccountingReportingService
{
    public function __construct(private AccountingService $ledger) {}

    private function lines(string $from, string $to, ?int $project = null)
    {
        return DB::table('journal_lines as l')->join('journal_entries as j', 'j.id', '=', 'l.journal_entry_id')
            ->join('ledger_accounts as a', 'a.id', '=', 'l.ledger_account_id')->where('j.status', 'posted')
            ->whereBetween('j.entry_date', [$from, $to])->when($project, fn ($q) => $q->where('l.project_id', $project));
    }

    public function cashFlows(string $from, string $to, ?int $project = null): array
    {
        $rows = $this->lines($from, $to, $project)->whereNotNull('a.payment_account_id')->where('j.source_type', '!=', 'opening_balance')
            ->select('l.debit', 'l.credit', 'j.uuid', 'j.source_type', 'j.source_reference', 'j.entry_date', 'a.name')->get();
        $groups = ['operating' => 0, 'investing' => 0, 'financing' => 0, 'unclassified' => 0];
        $details = [];
        foreach ($rows as $row) {
            $offsets = DB::table('journal_lines as l')->join('ledger_accounts as a', 'a.id', '=', 'l.ledger_account_id')
                ->join('journal_entries as j', 'j.id', '=', 'l.journal_entry_id')->where('j.uuid', $row->uuid)
                ->whereNull('a.payment_account_id')->pluck('a.code')->all();
            $category = 'operating';
            if (! $offsets || array_intersect($offsets, ['1950'])) {
                $category = 'unclassified';
            } elseif (array_intersect($offsets, ['2600', '3100', '3200'])) {
                $category = 'financing';
            } elseif (array_intersect($offsets, ['1400', '1700'])) {
                $category = 'investing';
            }
            $net = Money::cents($row->debit) - Money::cents($row->credit);
            $groups[$category] += $net;
            $details[] = [...(array) $row, 'category' => $category, 'net_usd' => Money::decimal($net)];
        }

        return ['totals' => array_map(fn ($value) => Money::decimal($value), $groups), 'rows' => $details];
    }

    public function aging(string $to, ?int $project = null): array
    {
        $customers = [];
        $sales = DB::table('apartment_sales as s')->join('customers as c', 'c.id', '=', 's.customer_id')
            ->join('apartments as a', 'a.id', '=', 's.apartment_id')->whereNull('s.deleted_at')
            ->when($project, fn ($q) => $q->where('a.project_id', $project))->select('s.id', 's.sale_id', 'c.name', 's.first_due_date', 's.sale_date')->get();
        foreach ($sales as $sale) {
            $rows = $this->lines('0001-01-01', $to, $project)->where('a.code', '1200')->where('l.apartment_sale_id', $sale->id)->get(['l.debit', 'l.credit']);
            $balance = $rows->sum(fn ($row) => Money::cents($row->debit) - Money::cents($row->credit));
            if ($balance <= 0) {
                continue;
            }
            $remaining = $balance;
            $schedule = DB::table('installments')->where('apartment_sale_id', $sale->id)->orderByDesc('due_date')->get();
            $buckets = ['current' => 0, 'days_1_30' => 0, 'days_31_60' => 0, 'days_61_90' => 0, 'days_91_plus' => 0];
            foreach ($schedule as $installment) {
                $paid = DB::table('account_transactions')->whereIn('status', ['posted', 'reversed'])
                    ->where('metadata->installment_id', $installment->id)->whereDate('transaction_date', '<=', $to)
                    ->get(['amount_usd', 'direction'])->sum(fn ($tx) => Money::cents($tx->amount_usd) * ($tx->direction === 'in' ? 1 : -1));
                $portion = min($remaining, max(0, Money::cents($installment->amount) - $paid));
                $buckets[$this->bucket($installment->due_date ?? $sale->sale_date, $to)] += $portion;
                $remaining -= $portion;
                if ($remaining <= 0) {
                    break;
                }
            }
            $buckets[$this->bucket($sale->first_due_date ?? $sale->sale_date, $to)] += $remaining;
            $customers[] = ['name' => $sale->name, 'reference' => $sale->sale_id, 'amount_usd' => Money::decimal($balance), ...array_map(fn ($v) => Money::decimal($v), $buckets)];
        }
        $suppliers = [];
        foreach (DB::table('supplier_invoices as i')->join('vendors as v', 'v.id', '=', 'i.vendor_id')->whereIn('i.status', ['approved', 'partial', 'paid'])
            ->whereDate('i.invoice_date', '<=', $to)->when($project, fn ($q) => $q->where('i.project_id', $project))->select('i.*', 'v.name')->get() as $invoice) {
            $paid = DB::table('supplier_invoice_payments')->where('supplier_invoice_id', $invoice->id)->whereDate('payment_date', '<=', $to)->sum('amount_usd');
            $balance = max(0, Money::cents($invoice->amount_usd) - Money::cents($paid));
            if ($balance > 0) {
                $suppliers[] = ['name' => $invoice->name, 'reference' => $invoice->invoice_number, 'due_date' => $invoice->due_date, 'amount_usd' => Money::decimal($balance), 'bucket' => $this->bucket($invoice->due_date, $to)];
            }
        }
        $otherPayables = $this->lines('0001-01-01', $to, $project)->where('a.code', '2100')->where(function ($q) {
            $q->where('l.description', 'like', 'Contract:%')->orWhere('l.description', 'like', 'Cost:%');
        })->selectRaw('l.description, SUM(l.credit) - SUM(l.debit) as outstanding, MIN(j.entry_date) as first_date')->groupBy('l.description')->get();
        foreach ($otherPayables as $payable) {
            $balance = Money::cents($payable->outstanding);
            if ($balance <= 0) {
                continue;
            }
            [$type, $id] = explode(':', $payable->description);
            $name = $type === 'Contract' ? DB::table('project_contracts')->where('id', $id)->value('contractor_name') : DB::table('accounting_operations')->where('id', $id)->value('reference');
            $suppliers[] = ['name' => $name ?: $payable->description, 'reference' => $payable->description, 'due_date' => null,
                'amount_usd' => Money::decimal($balance), 'bucket' => 'current'];
        }

        return ['customers' => $customers, 'suppliers' => $suppliers];
    }

    private function bucket(string $due, string $to): string
    {
        $days = (int) Carbon::parse($due)->startOfDay()->diffInDays(Carbon::parse($to)->startOfDay(), false);

        return $days <= 0 ? 'current' : ($days <= 30 ? 'days_1_30' : ($days <= 60 ? 'days_31_60' : ($days <= 90 ? 'days_61_90' : 'days_91_plus')));
    }

    public function ceo(string $from, string $to, ?int $project = null): array
    {
        $report = $this->ledger->report($from, $to, $project);
        $cash = $this->lines($from, $to, $project)->whereNotNull('a.payment_account_id')->where('j.source_type', '!=', 'opening_balance')->get(['l.debit', 'l.credit', 'j.source_type']);
        $month = Carbon::parse($to)->startOfMonth()->toDateString();
        $monthly = $this->ledger->report($month, $to, $project);
        $collections = $this->lines($month, $to, $project)->whereNotNull('a.payment_account_id')->whereIn('j.source_type', ['installment_payment', 'rental_payment', 'rental_payment_receipt'])
            ->get(['l.debit', 'l.credit'])->sum(fn ($r) => Money::cents($r->debit) - Money::cents($r->credit));
        $contracts = DB::table('apartment_sales as s')->join('apartments as a', 'a.id', '=', 's.apartment_id')->whereNull('s.deleted_at')
            ->whereNotIn('s.status', ['pending', 'cancelled', 'terminated', 'defaulted', 'closed'])->whereDate('s.sale_date', '<=', $to)
            ->when($project, fn ($q) => $q->where('a.project_id', $project))->sum('s.net_price');
        $projectCosts = $this->lines('0001-01-01', $to, $project)->whereNotNull('l.project_id')
            ->whereIn('j.source_type', ['material_consumption', 'material_return', 'contractor_bill', 'project_cost', 'opening_project_cost'])->get(['l.debit', 'l.credit', 'a.code']);
        $cost = $projectCosts->filter(fn ($r) => in_array($r->code, ['1500', '5150']))->sum(fn ($r) => Money::cents($r->debit) - Money::cents($r->credit));
        $warnings = DB::table('apartment_sales as s')->join('apartments as a', 'a.id', '=', 's.apartment_id')->whereNotNull('s.revenue_journal_id')->whereNull('s.accounting_cancelled_at')
            ->where('s.sale_kind', '!=', 'resale')->where('a.cost_finalized', false)->count();

        return ['cash_received' => Money::decimal($cash->sum(fn ($r) => Money::cents($r->debit))), 'cash_paid' => Money::decimal($cash->sum(fn ($r) => Money::cents($r->credit))),
            'total_sales' => Money::decimal(Money::cents($contracts)), 'collections_month' => Money::decimal($collections),
            'expenses_month' => $monthly['summary']['expenses'], 'project_costs' => Money::decimal($cost),
            'outstanding_approvals' => DB::table('accounting_operations')->where('status', 'draft')->where('kind', '!=', 'expense_payment')->count()
                + Expense::query()->whereNull('account_transaction_id')->where('approval_status', 'pending')->count()
                + DB::table('journal_entries')->where('status', 'draft')->count()
                + DB::table('purchase_orders')->where('status', 'draft')->count()
                + DB::table('supplier_invoices')->where('status', 'draft')->count()
                + DB::table('purchase_requests')->whereIn('status', ['pending', 'pending_admin_approval'])->whereNull('deleted_at')->count(), 'uncosted_sales' => $warnings];
    }

    public function projectProfitability(string $from, string $to): array
    {
        $rows = [];
        foreach (DB::table('projects')->whereNull('deleted_at')->get(['id', 'name']) as $project) {
            $report = $this->ledger->report($from, $to, $project->id);
            $cost = $this->ceo($from, $to, $project->id)['project_costs'];
            $area = DB::table('apartments')->where('project_id', $project->id)->whereNull('deleted_at')->sum('area_sqm');
            $rows[] = ['project_id' => $project->id, 'name' => $project->name, 'total_cost_usd' => $cost,
                'revenue_usd' => $report['summary']['revenue'], 'profit_usd' => $report['summary']['profit'],
                'cash_collected_usd' => $this->lines($from, $to, $project->id)->whereNotNull('a.payment_account_id')
                    ->whereIn('j.source_type', ['installment_payment', 'rental_payment', 'rental_payment_receipt'])->sum('l.debit'),
                'receivable_usd' => collect($report['trial_balance'])->firstWhere('code', '1200')['balance'] ?? '0.00',
                'area_sqm' => $area, 'cost_per_sqm' => $area > 0 ? Money::decimal((int) round(Money::cents($cost) / $area)) : null];
        }

        return $rows;
    }
}
