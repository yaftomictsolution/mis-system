<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        if (!Schema::hasTable('account_transactions') || !Schema::hasTable('accounts')) {
            return;
        }

        DB::transaction(function (): void {
            $transactions = DB::table('account_transactions')
                ->where('reference_type', 'municipality_receipt')
                ->where('direction', 'out')
                ->where('status', 'posted')
                ->orderBy('id')
                ->get(['id', 'account_id', 'amount']);

            foreach ($transactions as $transaction) {
                DB::table('accounts')
                    ->where('id', $transaction->account_id)
                    ->increment('current_balance', (float) $transaction->amount);

                DB::table('account_transactions')
                    ->where('id', $transaction->id)
                    ->update([
                        'status' => 'reversed',
                        'updated_at' => now(),
                    ]);
            }

            if (Schema::hasTable('municipality_receipts')) {
                DB::table('municipality_receipts')
                    ->whereNotNull('account_transaction_id')
                    ->update([
                        'account_transaction_id' => null,
                        'payment_currency_code' => null,
                        'exchange_rate_snapshot' => null,
                        'account_amount' => null,
                        'updated_at' => now(),
                    ]);
            }
        });
    }

    public function down(): void
    {
        // Historical municipality receipt postings are intentionally not re-applied.
    }
};
