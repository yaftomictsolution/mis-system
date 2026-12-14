<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::table('apartment_sales', function (Blueprint $table) {
            $table->timestamp('revenue_recognized_at')->nullable();
            $table->decimal('recognized_company_revenue', 18, 2)->nullable();
            $table->unsignedBigInteger('revenue_journal_id')->nullable()->index();
        });
        Schema::table('journal_lines', function (Blueprint $table) {
            $table->unsignedBigInteger('apartment_sale_id')->nullable()->index();
            $table->unsignedBigInteger('customer_id')->nullable()->index();
        });
        Schema::table('municipality_receipts', function (Blueprint $table) {
            // Existing company-funded payments retain their original meaning.
            $table->string('payment_source', 30)->default('legacy');
        });
        Schema::table('apartment_sale_financials', function (Blueprint $table) {
            $table->decimal('municipality_opening_paid', 18, 2)->default(0);
        });
        DB::table('apartment_sale_financials')->orderBy('id')->each(function ($financial) {
            $receipts = DB::table('municipality_receipts')->where('apartment_sale_id', $financial->apartment_sale_id)->sum('amount');
            DB::table('apartment_sale_financials')->where('id', $financial->id)->update([
                'municipality_opening_paid' => max(0, round((float) $financial->delivered_to_municipality - (float) $receipts, 2)),
            ]);
        });
    }

    public function down(): void
    {
        Schema::table('apartment_sale_financials', fn (Blueprint $table) => $table->dropColumn('municipality_opening_paid'));
        Schema::table('municipality_receipts', fn (Blueprint $table) => $table->dropColumn('payment_source'));
        Schema::table('journal_lines', fn (Blueprint $table) => $table->dropColumn(['apartment_sale_id', 'customer_id']));
        Schema::table('apartment_sales', fn (Blueprint $table) => $table->dropColumn(['revenue_recognized_at', 'recognized_company_revenue', 'revenue_journal_id']));
    }
};
