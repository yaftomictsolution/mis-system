<?php

namespace App\Services;

use App\Models\StockMovement;
use App\Support\AccountingMoney as Money;
use Illuminate\Support\Facades\DB;

class InventoryValuationService
{
    public function __construct(private AccountingService $ledger) {}

    public function receive(string $key, int $material, int $warehouse, float $quantity, int $cents, string $date): void
    {
        DB::table('inventory_valuations')->insertOrIgnore(['source_key' => $key, 'material_id' => $material, 'warehouse_id' => $warehouse,
            'entry_date' => $date, 'quantity' => $quantity, 'value_usd' => Money::decimal($cents), 'created_at' => now(), 'updated_at' => now()]);
    }

    public function movement(StockMovement $movement): void
    {
        if (! in_array($movement->reference_type, ['request_issue', 'request_return'])) {
            return;
        }
        DB::transaction(function () use ($movement) {
            DB::table('ledger_accounts')->orderBy('id')->lockForUpdate()->first();
            $key = 'movement:'.$movement->uuid;
            if (DB::table('inventory_valuations')->where('source_key', $key)->exists()) {
                return;
            }
            $rows = DB::table('inventory_valuations')->where('material_id', $movement->material_id)->where('warehouse_id', $movement->warehouse_id)->get();
            $return = $movement->reference_type === 'request_return';
            $quantity = (float) $movement->quantity;
            if ($quantity <= 0 || ! $movement->project_id) {
                $this->ledger->fail('Material costing requires a positive quantity and project.');
            }
            if (! $return) {
                $available = (float) $rows->sum('quantity');
                $value = $rows->sum(fn ($r) => Money::cents($r->value_usd));
                if ($quantity > $available + 0.00001 || $value <= 0) {
                    $this->ledger->fail('Value the warehouse opening stock or receive it through an approved purchase order before issuing materials.');
                }
                $cost = (int) round($value * $quantity / $available);
            } else {
                $issued = $rows->where('request_item_id', $movement->material_request_item_id)->where('quantity', '<', 0);
                $returned = $rows->where('request_item_id', $movement->material_request_item_id)->where('quantity', '>', 0);
                $issuedQty = -(float) $issued->sum('quantity');
                $returnedQty = (float) $returned->sum('quantity');
                $issuedCost = -$issued->sum(fn ($r) => Money::cents($r->value_usd));
                $returnedCost = $returned->sum(fn ($r) => Money::cents($r->value_usd));
                if ($quantity > $issuedQty - $returnedQty + 0.00001 || $issuedQty <= 0) {
                    $this->ledger->fail('Return exceeds the valued stock issued for this request.');
                }
                $cost = abs($quantity - ($issuedQty - $returnedQty)) < 0.00001 ? $issuedCost - $returnedCost : (int) round($issuedCost * $quantity / $issuedQty);
            }
            if ($cost <= 0) {
                $this->ledger->fail('Material issue value rounds to zero; review its unit cost.');
            }
            $project = $movement->project_id;
            $amount = Money::decimal($cost);
            $date = $movement->movement_date->toDateString();
            $this->ledger->automatic($key, $date, $movement->reference_no ?: $movement->uuid, $return ? 'Materials returned to warehouse' : 'Materials consumed by project', [
                ['ledger_account_id' => $this->ledger->accountId('1500'), 'debit' => $return ? 0 : $amount, 'credit' => $return ? $amount : 0, 'project_id' => $project, 'cost_category' => 'materials'],
                ['ledger_account_id' => $this->ledger->accountId('1300'), 'credit' => $return ? 0 : $amount, 'debit' => $return ? $amount : 0, 'project_id' => $project],
            ], $movement->issued_by_user_id, $return ? 'material_return' : 'material_consumption');
            DB::table('inventory_valuations')->insert(['source_key' => $key, 'material_id' => $movement->material_id, 'warehouse_id' => $movement->warehouse_id,
                'project_id' => $project, 'request_item_id' => $movement->material_request_item_id, 'entry_date' => $date,
                'quantity' => $quantity * ($return ? 1 : -1), 'value_usd' => Money::decimal($cost * ($return ? 1 : -1)), 'created_at' => now(), 'updated_at' => now()]);
        });
    }
}
