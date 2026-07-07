<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Str;

return new class extends Migration
{
    public function up(): void
    {
        if (!Schema::hasTable('document_types')) {
            return;
        }

        $now = now();
        $rows = [
            ['module' => 'employee', 'code' => 'employee_contract', 'label' => 'Employee Contract'],
            ['module' => 'employee', 'code' => 'employee_id_document', 'label' => 'Employee ID Document'],
            ['module' => 'employee', 'code' => 'employee_attachment', 'label' => 'Employee Attachment'],
        ];

        foreach ($rows as $row) {
            $existing = DB::table('document_types')
                ->where('module', $row['module'])
                ->where('code', $row['code'])
                ->first(['uuid', 'created_at']);

            DB::table('document_types')->updateOrInsert(
                ['module' => $row['module'], 'code' => $row['code']],
                [
                    'uuid' => $existing?->uuid ?: (string) Str::uuid(),
                    'label' => $row['label'],
                    'is_active' => true,
                    'updated_at' => $now,
                    'created_at' => $existing?->created_at ?: $now,
                ]
            );
        }
    }

    public function down(): void
    {
        if (!Schema::hasTable('document_types')) {
            return;
        }

        DB::table('document_types')
            ->where('module', 'employee')
            ->whereIn('code', ['employee_contract', 'employee_id_document', 'employee_attachment'])
            ->delete();
    }
};
