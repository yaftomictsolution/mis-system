<?php

use App\Services\TaxCalculationService;
use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Str;

return new class extends Migration
{
    public function up(): void
    {
        Schema::table('vendors', function (Blueprint $table): void {
            $table->string('taxpayer_id', 80)->nullable()->after('email');
            $table->boolean('has_valid_business_license')->default(false)->after('taxpayer_id');
            $table->date('business_license_expires_at')->nullable()->after('has_valid_business_license');
            $table->string('tax_purchase_category', 40)->default('goods')->after('business_license_expires_at');
        });

        Schema::create('tax_settings', function (Blueprint $table): void {
            $table->id();
            $table->unsignedInteger('version')->default(1);
            $table->json('rules');
            $table->boolean('is_active')->default(false);
            $table->date('effective_from')->nullable();
            $table->foreignId('confirmed_by')->nullable()->constrained('users')->nullOnDelete();
            $table->timestamp('confirmed_at')->nullable();
            $table->timestamps();
        });

        Schema::create('tax_assessments', function (Blueprint $table): void {
            $table->id();
            $table->uuid('uuid')->unique();
            $table->string('tax_type', 40);
            $table->string('source_module', 50);
            $table->unsignedBigInteger('source_id')->nullable();
            $table->string('source_uuid', 80);
            $table->string('reference', 160)->nullable();
            $table->string('fiscal_year', 20);
            $table->date('tax_date')->index();
            $table->decimal('taxable_base_afn', 18, 2)->default(0);
            $table->decimal('taxable_base_usd', 18, 2)->default(0);
            $table->decimal('rate_percent', 8, 4)->default(0);
            $table->decimal('tax_amount_afn', 18, 2)->default(0);
            $table->decimal('tax_amount_usd', 18, 2)->default(0);
            $table->string('status', 30)->default('accrued');
            $table->foreignId('project_id')->nullable()->constrained('projects')->nullOnDelete();
            $table->foreignId('journal_entry_id')->nullable()->constrained('journal_entries')->nullOnDelete();
            $table->json('calculation_snapshot')->nullable();
            $table->timestamps();
            $table->unique(['tax_type', 'source_module', 'source_uuid'], 'tax_assessment_source_unique');
            $table->index(['tax_type', 'fiscal_year', 'status']);
            $table->index(['source_module', 'source_id']);
        });

        Schema::create('tax_remittances', function (Blueprint $table): void {
            $table->id();
            $table->uuid('uuid')->unique();
            $table->string('tax_type', 40);
            $table->string('fiscal_year', 20);
            $table->foreignId('account_transaction_id')->unique()->constrained('account_transactions')->restrictOnDelete();
            $table->decimal('amount_afn', 18, 2);
            $table->decimal('amount_usd', 18, 2);
            $table->date('payment_date');
            $table->string('document_reference', 160);
            $table->text('notes')->nullable();
            $table->foreignId('created_by')->nullable()->constrained('users')->nullOnDelete();
            $table->timestamps();
            $table->index(['tax_type', 'fiscal_year']);
        });

        DB::table('tax_settings')->insert([
            'version' => 1,
            'rules' => json_encode(app(TaxCalculationService::class)->defaultRules()),
            'is_active' => false,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        foreach ([
            '1250' => ['Tax Withheld by Customers Receivable', 'asset'],
            '5960' => ['Business Receipts Tax Expense', 'expense'],
            '5970' => ['Profit Tax Expense', 'expense'],
        ] as $code => [$name, $type]) {
            DB::table('ledger_accounts')->insertOrIgnore([
                'uuid' => (string) Str::uuid(),
                'code' => $code,
                'name' => $name,
                'type' => $type,
                'is_active' => true,
                'created_at' => now(),
                'updated_at' => now(),
            ]);
        }
    }

    public function down(): void
    {
        Schema::dropIfExists('tax_remittances');
        Schema::dropIfExists('tax_assessments');
        Schema::dropIfExists('tax_settings');
        Schema::table('vendors', function (Blueprint $table): void {
            $table->dropColumn(['taxpayer_id', 'has_valid_business_license', 'business_license_expires_at', 'tax_purchase_category']);
        });
    }
};
