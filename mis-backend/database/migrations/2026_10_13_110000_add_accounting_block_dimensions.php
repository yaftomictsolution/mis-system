<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::table('apartments', fn (Blueprint $t) => $t->string('block_name', 80)->default(''));
        Schema::table('journal_lines', fn (Blueprint $t) => $t->string('block_name', 80)->default(''));
        Schema::table('project_budgets', fn (Blueprint $t) => $t->string('block_name', 80)->default(''));
    }

    public function down(): void
    {
        Schema::table('journal_lines', fn (Blueprint $t) => $t->dropColumn('block_name'));
        Schema::table('project_budgets', fn (Blueprint $t) => $t->dropColumn('block_name'));
        Schema::table('apartments', fn (Blueprint $t) => $t->dropColumn('block_name'));
    }
};
