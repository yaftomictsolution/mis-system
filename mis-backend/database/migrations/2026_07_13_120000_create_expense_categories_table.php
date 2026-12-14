<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('expense_categories', function (Blueprint $table): void {
            $table->id();
            $table->uuid('uuid')->unique();
            $table->string('name', 120);
            $table->string('normalized_name', 120)->unique();
            $table->text('description')->nullable();
            $table->boolean('is_active')->default(true);
            $table->foreignId('created_by_user_id')->nullable()->constrained('users')->nullOnDelete();
            $table->softDeletes();
            $table->timestamps();

            $table->index(['is_active', 'updated_at']);
        });

        $timestamp = now();
        DB::table('expense_categories')->insert([
            $this->defaultRow('00000000-0000-4000-8000-000000000101', 'Salaries', 'Recurring employee salary and wage expenses.', $timestamp),
            $this->defaultRow('00000000-0000-4000-8000-000000000102', 'Office Rent', 'Monthly or periodic office and branch rent payments.', $timestamp),
            $this->defaultRow('00000000-0000-4000-8000-000000000103', 'Electricity', 'Utility payments related to electrical service.', $timestamp),
            $this->defaultRow('00000000-0000-4000-8000-000000000104', 'Internet', 'Internet, connectivity, and communication subscriptions.', $timestamp),
            $this->defaultRow('00000000-0000-4000-8000-000000000105', 'Transportation', 'Transport, fuel, and movement-related operating costs.', $timestamp),
            $this->defaultRow('00000000-0000-4000-8000-000000000106', 'Equipment Purchase', 'Tools, devices, furniture, and office equipment purchases.', $timestamp),
            $this->defaultRow('00000000-0000-4000-8000-000000000107', 'Other Expenses', 'Any valid operating expense outside the standard categories.', $timestamp),
        ]);
    }

    public function down(): void
    {
        Schema::dropIfExists('expense_categories');
    }

    private function defaultRow(string $uuid, string $name, string $description, mixed $timestamp): array
    {
        return [
            'uuid' => $uuid,
            'name' => $name,
            'normalized_name' => mb_strtolower($name),
            'description' => $description,
            'is_active' => true,
            'created_at' => $timestamp,
            'updated_at' => $timestamp,
        ];
    }
};
