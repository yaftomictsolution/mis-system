<?php

namespace App\Services;

use App\Models\PurchaseRequest;
use App\Models\User;
use App\Notifications\InventoryRequestApprovalRequiredNotification;
use App\Support\AccountingMoney as Money;
use Illuminate\Support\Facades\DB;

class ProcurementAccountingService
{
    public function __construct(private AccountingService $ledger, private AccountLedgerService $payments) {}

    private function retry(string $table, array $data, int $actor): ?object
    {
        DB::table('ledger_accounts')->orderBy('id')->lockForUpdate()->first();
        $row = DB::table($table)->where('uuid', $data['uuid'])->first();
        if ($row && ((int) $row->created_by !== $actor || $row->request_hash !== hash('sha256', json_encode($data)))) {
            $this->ledger->fail('This ID has already been used for different data.');
        }

        return $row;
    }

    private function notify(string $permission, string $title, string $message): void
    {
        $url = $permission === 'purchase_requests.receive' ? '/purchase-requests?queue=receive-ready' : '/purchase-requests?queue=finance-payment';
        foreach (User::where('status', 'active')->get() as $user) {
            if ($user->hasRole('Admin') || $user->can($permission)) {
                $user->notify(new InventoryRequestApprovalRequiredNotification(['title' => $title, 'message' => $message, 'category' => 'accounting', 'action_url' => $url, 'url' => $url]));
            }
        }
    }

    public function order(array $data, int $actor): object
    {
        return DB::transaction(function () use ($data, $actor) {
            if ($existing = $this->retry('purchase_orders', $data, $actor)) {
                return $existing;
            }
            $request = PurchaseRequest::with('items')->lockForUpdate()->find($data['purchase_request_id']);
            if (! $request) {
                $this->ledger->fail('This purchase order cannot be linked because its purchase request no longer exists. Recreate the order from an active approved request.');
            }
            if ($request->status !== 'approved' || $request->payment_account_transaction_id || ! $request->vendor_id) {
                $this->ledger->fail('Use an approved, unpaid purchase request with a supplier.');
            }
            if ($request->procurement_review_required && $request->procurement_review_hash !== $request->procurementFingerprint()) {
                $this->ledger->fail('Procurement must recheck the changed request before an order is created.');
            }
            if (DB::table('purchase_orders')->where('purchase_request_id', $request->id)->exists()) {
                $this->ledger->fail('This request already has a purchase order.');
            }
            $approved = $request->items->where('quantity_approved', '>', 0)->values();
            $quoted = collect($data['items'] ?? [])->keyBy('id');
            if (isset($data['items']) && ($quoted->count() !== $approved->count()
                || $approved->contains(fn ($item) => ! $quoted->has($item->id)))) {
                $this->ledger->fail('Enter a supplier price for each approved item on this request only.');
            }
            $total = 0;
            $items = $approved->map(function ($item) use (&$total, $quoted) {
                // Older drafts do not include a supplier quote. Quantities always come from the approval.
                $price = $quoted->isEmpty() ? $item->estimated_unit_price : $quoted->get($item->id)['unit_price'];
                $cost = Money::cents(round((float) $item->quantity_approved * (float) $price, 2));
                if ($cost <= 0) {
                    $this->ledger->fail('Approved items need quantities and unit prices before creating an order.');
                }
                $total += $cost;

                return ['id' => $item->id, 'uuid' => $item->uuid, 'name' => $item->asset_name ?: $item->material?->name, 'kind' => $item->item_kind, 'quantity' => $item->quantity_approved, 'unit_price' => $price, 'total_usd' => Money::decimal($cost)];
            })->all();
            if (! $items) {
                $this->ledger->fail('Purchase request has no approved items.');
            }
            $id = DB::table('purchase_orders')->insertGetId(['uuid' => $data['uuid'], 'request_hash' => hash('sha256', json_encode($data)), 'number' => 'PO-'.strtoupper($data['uuid']), 'purchase_request_id' => $request->id, 'vendor_id' => $request->vendor_id, 'project_id' => $request->project_id, 'order_date' => $data['order_date'], 'total_usd' => Money::decimal($total), 'items' => json_encode($items), 'document_reference' => $data['document_reference'], 'notes' => $data['notes'] ?? null, 'created_by' => $actor, 'status' => 'draft', 'created_at' => now(), 'updated_at' => now()]);
            $this->notify('purchase_orders.approve', 'Purchase order awaiting approval', 'Review the purchase order and supporting reference before goods are received.');
            DB::table('purchase_orders')->where('id', $id)->update(['number' => sprintf('PO-%s-%06d', substr($data['order_date'], 0, 4), $id)]);
            if (! empty($data['evidence_uuid'])) {
                DB::table('purchase_orders')->where('id', $id)->update(['evidence_uuid' => $data['evidence_uuid']]);
            }
            $request->touch();

            return DB::table('purchase_orders')->where('id', $id)->first();
        });
    }

    public function approveOrder(string $uuid, int $actor): object
    {
        return DB::transaction(function () use ($uuid, $actor) {
            $order = DB::table('purchase_orders')->where('uuid', $uuid)->lockForUpdate()->first();
            abort_unless($order, 404);
            if ($order->status === 'approved') {
                return $order;
            }
            if ((int) $order->created_by === $actor) {
                $this->ledger->fail('A different authorized user must approve this purchase order.');
            }
            $request = PurchaseRequest::lockForUpdate()->find($order->purchase_request_id);
            if (! $request) {
                $this->ledger->fail('This purchase order is linked to a missing purchase request. It cannot be approved; create a new order from an active approved request.');
            }
            if ($request->status !== 'approved' || $request->payment_account_transaction_id) {
                $this->ledger->fail('The source request must still be approved and unpaid.');
            }
            DB::table('purchase_orders')->where('id', $order->id)->update(['status' => 'approved', 'approved_by' => $actor, 'approved_at' => now(), 'updated_at' => now()]);
            $request->touch();
            $this->notify('purchase_requests.receive', 'Purchase order approved', 'Receive the goods from the Purchase Requests page, then record a matched supplier invoice.');

            return DB::table('purchase_orders')->where('id', $order->id)->first();
        });
    }

    public function recordReceipt(PurchaseRequest $request, string $date, ?int $actor): void
    {
        $order = DB::table('purchase_orders')->where('purchase_request_id', $request->id)->where('status', 'approved')->lockForUpdate()->first();
        if (! $order) {
            return;
        }
        $items = json_decode($order->items, true);
        $total = 0;
        foreach ($request->fresh('items')->items as $item) {
            if ((float) $item->quantity_received === 0.0) {
                continue;
            }
            $snapshot = collect($items)->firstWhere('id', $item->id);
            if (! $snapshot) {
                $this->ledger->fail('Received item is not in the approved purchase order.');
            }
            // Use the approved PO cost, not an editable receive-time price.
            $cost = Money::cents(round((float) $item->quantity_received * (float) $snapshot['unit_price'], 2));
            $previous = DB::table('journal_lines as l')->join('journal_entries as j', 'j.id', '=', 'l.journal_entry_id')->where('j.source_type', 'goods_receipt')->where('j.source_reference', 'PO:'.$order->uuid.':'.$item->uuid)->sum('l.debit');
            $delta = $cost - Money::cents($previous);
            if ($delta <= 0) {
                continue;
            }
            $code = $item->item_kind === 'asset' ? '1700' : '1300';
            $this->ledger->automatic('receipt:'.$order->uuid.':'.$item->uuid.':'.$cost, $date, 'PO:'.$order->uuid.':'.$item->uuid, 'Goods received for '.$order->number, [['ledger_account_id' => $this->ledger->accountId($code), 'debit' => Money::decimal($delta), 'project_id' => $order->project_id, 'cost_category' => $item->item_kind === 'asset' ? 'equipment' : 'materials'], ['ledger_account_id' => $this->ledger->accountId('2700'), 'credit' => Money::decimal($delta), 'project_id' => $order->project_id]], $actor, 'goods_receipt');
            if ($item->material_id && $request->warehouse_id) {
                app(InventoryValuationService::class)->receive(
                    'receipt:'.$order->uuid.':'.$item->uuid.':'.$cost, $item->material_id, $request->warehouse_id,
                    $delta / 100 / (float) $snapshot['unit_price'], $delta, $date);
            }
            $total += $delta;
        }
        if ($total) {
            $this->notify('supplier_invoices.manage', 'Goods received', 'Goods are received. Finance can now enter the supplier invoice against the approved purchase order.');
        }
    }

    private function receivedValue(object $order): int
    {
        return Money::cents(DB::table('journal_lines as l')->join('journal_entries as j', 'j.id', '=', 'l.journal_entry_id')->where('j.status', 'posted')->where('j.source_type', 'goods_receipt')->where('j.source_reference', 'like', 'PO:'.$order->uuid.':%')->sum('l.debit'));
    }

    public function invoice(array $data, int $actor): object
    {
        return DB::transaction(function () use ($data, $actor) {
            if ($existing = $this->retry('supplier_invoices', $data, $actor)) {
                return $existing;
            }
            $order = DB::table('purchase_orders')->where('id', $data['purchase_order_id'])->where('status', 'approved')->lockForUpdate()->first();
            if (! $order) {
                $this->ledger->fail('Select an approved purchase order.');
            }
            $this->ledger->assertOpen($data['invoice_date']);
            $amount = Money::cents($data['amount_usd']);
            if ($amount <= 0) {
                $this->ledger->fail('Invoice amount must be positive.');
            }
            $reserved = Money::cents(DB::table('supplier_invoices')->where('purchase_order_id', $order->id)->sum('amount_usd'));
            if ($amount + $reserved > $this->receivedValue($order)) {
                $this->ledger->fail('Invoice total exceeds goods received less invoices already recorded.');
            }
            if (DB::table('supplier_invoices')->where('vendor_id', $order->vendor_id)->where('invoice_number', $data['invoice_number'])->exists()) {
                $this->ledger->fail('This supplier invoice number already exists.');
            }
            $id = DB::table('supplier_invoices')->insertGetId(['uuid' => $data['uuid'], 'request_hash' => hash('sha256', json_encode($data)), 'invoice_number' => $data['invoice_number'], 'purchase_order_id' => $order->id, 'vendor_id' => $order->vendor_id, 'project_id' => $order->project_id, 'invoice_date' => $data['invoice_date'], 'due_date' => $data['due_date'], 'amount_usd' => Money::decimal($amount), 'document_reference' => $data['document_reference'], 'created_by' => $actor, 'status' => 'draft', 'created_at' => now(), 'updated_at' => now()]);
            $this->notify('supplier_invoices.approve', 'Supplier invoice awaiting approval', 'Review the supplier invoice against the approved order and received goods.');
            if (! empty($data['evidence_uuid'])) {
                DB::table('supplier_invoices')->where('id', $id)->update(['evidence_uuid' => $data['evidence_uuid']]);
            }

            return DB::table('supplier_invoices')->where('id', $id)->first();
        });
    }

    public function approveInvoice(string $uuid, int $actor): object
    {
        return DB::transaction(function () use ($uuid, $actor) {
            $invoice = DB::table('supplier_invoices')->where('uuid', $uuid)->lockForUpdate()->first();
            abort_unless($invoice, 404);
            if ($invoice->status !== 'draft') {
                return $invoice;
            }
            if ((int) $invoice->created_by === $actor) {
                $this->ledger->fail('A different authorized user must approve this supplier invoice.');
            }
            $amount = $invoice->amount_usd;
            $this->ledger->automatic('invoice:'.$uuid, $invoice->invoice_date, $invoice->document_reference, 'Supplier invoice '.$invoice->invoice_number, [['ledger_account_id' => $this->ledger->accountId('2700'), 'debit' => $amount, 'project_id' => $invoice->project_id], ['ledger_account_id' => $this->ledger->accountId('2100'), 'credit' => $amount, 'project_id' => $invoice->project_id]], $actor, 'supplier_invoice');
            DB::table('supplier_invoices')->where('id', $invoice->id)->update(['status' => 'approved', 'approved_by' => $actor, 'updated_at' => now()]);
            $this->notify('supplier_invoices.pay', 'Supplier invoice approved', 'Finance can post a payment voucher against this supplier invoice.');

            return DB::table('supplier_invoices')->where('id', $invoice->id)->first();
        });
    }

    public function pay(string $uuid, array $data, int $actor): object
    {
        return DB::transaction(function () use ($uuid, $data, $actor) {
            if ($existing = $this->retry('supplier_invoice_payments', $data, $actor)) {
                $invoice = DB::table('supplier_invoices')->where('id', $existing->supplier_invoice_id)->first();
                if ($invoice->uuid !== $uuid) {
                    $this->ledger->fail('This payment belongs to a different invoice.');
                }

                return $existing;
            }
            $invoice = DB::table('supplier_invoices')->where('uuid', $uuid)->lockForUpdate()->first();
            abort_unless($invoice, 404);
            if (! in_array($invoice->status, ['approved', 'partial'])) {
                $this->ledger->fail('Only approved, unpaid invoices can be paid.');
            }
            if ($data['payment_date'] < $invoice->invoice_date) {
                $this->ledger->fail('Payment date must not be before the supplier invoice date.');
            }
            $amount = Money::cents($data['amount_usd']);
            if ($amount <= 0 || $amount + Money::cents($invoice->paid_usd) > Money::cents($invoice->amount_usd)) {
                $this->ledger->fail('Payment exceeds the outstanding invoice amount.');
            }
            $account = DB::table('accounts')->where('id', $data['account_id'])->where('status', 'active')->whereNull('deleted_at')->first();
            if (! $account) {
                $this->ledger->fail('Select an active payment account.');
            }
            $tax = app(TaxManagementService::class)->supplierPaymentCalculation((int) $invoice->vendor_id, $data['payment_date'], $amount / 100, (int) $invoice->id);
            $netUsd = round($amount / 100 - (float) $tax['tax_usd'], 2);
            if ($netUsd <= 0) {
                $this->ledger->fail('Tax withholding must be smaller than the supplier payment.');
            }
            $posting = $this->payments->postModuleTransaction(
                $account->id, $netUsd, 'USD', 'out', 'accounting', 'supplier_invoice_payment', $data['uuid'],
                'Supplier invoice '.$invoice->invoice_number.' / '.$data['document_reference'], 'bank_transfer', $data['payment_date'], $actor,
                ['supplier_invoice_id' => $invoice->id, 'project_id' => $invoice->project_id,
                    'gross_amount_usd' => round($amount / 100, 2), 'tax_withheld_usd' => (float) $tax['tax_usd'],
                    'tax_withheld_afn' => (float) $tax['tax_afn'], 'tax_type' => 'purchase_withholding']
            );
            $id = DB::table('supplier_invoice_payments')->insertGetId([
                'uuid' => $data['uuid'], 'request_hash' => hash('sha256', json_encode($data)), 'supplier_invoice_id' => $invoice->id,
                'account_transaction_id' => $posting['transaction']->id, 'amount_usd' => Money::decimal($amount),
                'gross_amount_afn' => (int) $tax['rules_version'] > 0 ? $tax['base_afn'] : null,
                'tax_withheld_afn' => $tax['tax_afn'], 'tax_withheld_usd' => $tax['tax_usd'],
                'tax_rate_percent' => $tax['rate_percent'], 'usd_to_afn_rate' => $tax['rate'],
                'document_reference' => $data['document_reference'], 'payment_date' => $data['payment_date'],
                'created_by' => $actor, 'created_at' => now(), 'updated_at' => now(),
            ]);
            $paid = Money::cents($invoice->paid_usd) + $amount;
            if (! empty($data['evidence_uuid'])) {
                DB::table('supplier_invoice_payments')->where('id', $id)->update(['evidence_uuid' => $data['evidence_uuid']]);
            }
            DB::table('supplier_invoices')->where('id', $invoice->id)->update(['paid_usd' => Money::decimal($paid), 'status' => $paid === Money::cents($invoice->amount_usd) ? 'paid' : 'partial', 'updated_at' => now()]);

            $payment = DB::table('supplier_invoice_payments')->where('id', $id)->first();
            $journalEntryId = DB::table('journal_entries')->where('source_key', 'cash:'.$posting['transaction']->uuid)->value('id');
            app(TaxManagementService::class)->recordSupplierPayment($payment, $invoice, $tax, $journalEntryId ? (int) $journalEntryId : null);

            return $payment;
        }, 3);
    }
}
