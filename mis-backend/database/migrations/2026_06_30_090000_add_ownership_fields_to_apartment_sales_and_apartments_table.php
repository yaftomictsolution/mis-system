<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::table('apartment_sales', function (Blueprint $table): void {
            $table->string('sale_kind', 20)->default('primary')->after('customer_id');
            $table->foreignId('previous_sale_id')->nullable()->after('sale_kind')->constrained('apartment_sales')->nullOnDelete();
            $table->foreignId('seller_customer_id')->nullable()->after('previous_sale_id')->constrained('customers')->nullOnDelete();
            $table->unsignedInteger('ownership_sequence')->nullable()->after('seller_customer_id');
            $table->timestamp('ownership_started_at')->nullable()->after('ownership_sequence');
            $table->timestamp('ownership_ended_at')->nullable()->after('ownership_started_at');
        });

        Schema::table('apartments', function (Blueprint $table): void {
            $table->foreignId('current_owner_sale_id')->nullable()->after('township_id')->constrained('apartment_sales')->nullOnDelete();
        });

        $apartmentIds = DB::table('apartments')->pluck('id');

        foreach ($apartmentIds as $apartmentId) {
            $issuedSales = DB::table('apartment_sales')
                ->select([
                    'id',
                    'customer_id',
                    'sale_date',
                    'approved_at',
                    'deed_issued_at',
                ])
                ->where('apartment_id', $apartmentId)
                ->whereNull('deleted_at')
                ->where('deed_status', 'issued')
                ->whereNotIn('status', ['cancelled', 'terminated', 'defaulted'])
                ->orderByRaw('COALESCE(deed_issued_at, approved_at, sale_date, created_at) asc')
                ->orderBy('id')
                ->get();

            $previous = null;
            foreach ($issuedSales as $index => $sale) {
                $startedAt = $sale->deed_issued_at ?: ($sale->approved_at ?: $sale->sale_date);

                DB::table('apartment_sales')
                    ->where('id', $sale->id)
                    ->update([
                        'sale_kind' => $index === 0 ? 'primary' : 'resale',
                        'previous_sale_id' => $previous?->id,
                        'seller_customer_id' => $previous?->customer_id,
                        'ownership_sequence' => $index + 1,
                        'ownership_started_at' => $startedAt,
                    ]);

                if ($previous) {
                    DB::table('apartment_sales')
                        ->where('id', $previous->id)
                        ->update([
                            'ownership_ended_at' => $startedAt,
                        ]);
                }

                $previous = $sale;
            }

            if ($previous) {
                DB::table('apartments')
                    ->where('id', $apartmentId)
                    ->update([
                        'current_owner_sale_id' => $previous->id,
                    ]);
                continue;
            }

            $firstOpenSale = DB::table('apartment_sales')
                ->select(['id'])
                ->where('apartment_id', $apartmentId)
                ->whereNull('deleted_at')
                ->orderByRaw('COALESCE(sale_date, created_at) asc')
                ->orderBy('id')
                ->first();

            if ($firstOpenSale) {
                DB::table('apartment_sales')
                    ->where('id', $firstOpenSale->id)
                    ->update([
                        'sale_kind' => 'primary',
                        'ownership_sequence' => 1,
                    ]);
            }
        }
    }

    public function down(): void
    {
        Schema::table('apartments', function (Blueprint $table): void {
            $table->dropConstrainedForeignId('current_owner_sale_id');
        });

        Schema::table('apartment_sales', function (Blueprint $table): void {
            $table->dropConstrainedForeignId('seller_customer_id');
            $table->dropConstrainedForeignId('previous_sale_id');
            $table->dropColumn([
                'sale_kind',
                'ownership_sequence',
                'ownership_started_at',
                'ownership_ended_at',
            ]);
        });
    }
};
