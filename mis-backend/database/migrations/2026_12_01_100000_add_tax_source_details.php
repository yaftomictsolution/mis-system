<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::table('tax_assessments', function (Blueprint $table): void {
            $table->foreignId('vendor_id')->nullable()->after('project_id')->constrained('vendors')->nullOnDelete();
        });

        Schema::table('supplier_invoice_payments', function (Blueprint $table): void {
            $table->decimal('gross_amount_afn', 18, 2)->nullable()->after('amount_usd');
            $table->decimal('tax_withheld_afn', 18, 2)->default(0)->after('gross_amount_afn');
            $table->decimal('tax_withheld_usd', 18, 2)->default(0)->after('tax_withheld_afn');
            $table->decimal('tax_rate_percent', 8, 4)->default(0)->after('tax_withheld_usd');
            $table->decimal('usd_to_afn_rate', 12, 6)->default(1)->after('tax_rate_percent');
        });

        Schema::table('apartment_rentals', function (Blueprint $table): void {
            $table->boolean('tax_withholding_applicable')->default(true)->after('monthly_rent');
        });

        Schema::table('rental_payment_receipts', function (Blueprint $table): void {
            $table->decimal('tax_withheld_afn', 18, 2)->default(0)->after('amount');
            $table->decimal('tax_withheld_usd', 18, 2)->default(0)->after('tax_withheld_afn');
            $table->decimal('tax_rate_percent', 8, 4)->default(0)->after('tax_withheld_usd');
            $table->decimal('usd_to_afn_rate', 12, 6)->default(1)->after('tax_rate_percent');
        });
    }

    public function down(): void
    {
        Schema::table('rental_payment_receipts', function (Blueprint $table): void {
            $table->dropColumn(['tax_withheld_afn', 'tax_withheld_usd', 'tax_rate_percent', 'usd_to_afn_rate']);
        });

        Schema::table('apartment_rentals', function (Blueprint $table): void {
            $table->dropColumn('tax_withholding_applicable');
        });

        Schema::table('supplier_invoice_payments', function (Blueprint $table): void {
            $table->dropColumn(['gross_amount_afn', 'tax_withheld_afn', 'tax_withheld_usd', 'tax_rate_percent', 'usd_to_afn_rate']);
        });

        Schema::table('tax_assessments', function (Blueprint $table): void {
            $table->dropConstrainedForeignId('vendor_id');
        });
    }
};
