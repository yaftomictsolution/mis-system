<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        if (! Schema::hasColumn('material_request_items', 'quantity_returned')) {
            Schema::table('material_request_items', function (Blueprint $table): void {
                $table->decimal('quantity_returned', 14, 2)->default(0)->after('quantity_issued');
            });
        }
    }

    public function down(): void
    {
        if (Schema::hasColumn('material_request_items', 'quantity_returned')) {
            Schema::table('material_request_items', function (Blueprint $table): void {
                $table->dropColumn('quantity_returned');
            });
        }
    }
};
