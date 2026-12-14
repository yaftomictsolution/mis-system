<?php

namespace App\Services;

use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Storage;

class AccountingEvidenceService
{
    public function assertOwned(string $uuid, int $actor): object
    {
        $file = DB::table('accounting_evidence')->where('uuid', $uuid)->first();
        if (! $file || (int) $file->uploaded_by !== $actor || ! Storage::disk('local')->exists($file->file_path)) {
            app(AccountingService::class)->fail('Upload a supporting document using the current account before submitting.');
        }

        return $file;
    }

    public function upload(string $uuid, UploadedFile $file, int $actor): object
    {
        $hash = hash_file('sha256', $file->getRealPath());

        return DB::transaction(function () use ($uuid, $file, $actor, $hash) {
            DB::table('ledger_accounts')->orderBy('id')->lockForUpdate()->first();
            if ($existing = DB::table('accounting_evidence')->where('uuid', $uuid)->first()) {
                if ((int) $existing->uploaded_by !== $actor || $existing->sha256 !== $hash) {
                    app(AccountingService::class)->fail('This document ID already belongs to a different upload.');
                }

                return $existing;
            }
            $path = $file->storeAs('accounting-evidence', $uuid, 'local');
            DB::table('accounting_evidence')->insert(['uuid' => $uuid, 'file_name' => basename($file->getClientOriginalName()),
                'file_path' => $path, 'sha256' => $hash, 'mime_type' => $file->getMimeType(), 'size' => $file->getSize(),
                'uploaded_by' => $actor, 'created_at' => now(), 'updated_at' => now()]);

            return DB::table('accounting_evidence')->where('uuid', $uuid)->first();
        });
    }
}
