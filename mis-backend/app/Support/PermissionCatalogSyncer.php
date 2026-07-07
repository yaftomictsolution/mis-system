<?php

namespace App\Support;

use Illuminate\Support\Arr;
use Illuminate\Support\Facades\Config;
use Spatie\Permission\Models\Permission;
use Spatie\Permission\PermissionRegistrar;

final class PermissionCatalogSyncer
{
    public static function sync(?string $guardName = null): void
    {
        $guard = trim((string) ($guardName ?: 'web')) ?: 'web';
        $configured = Config::get('permission.permissions');

        if (! is_array($configured)) {
            return;
        }

        $names = collect(Arr::flatten($configured))
            ->filter(fn ($value) => is_string($value))
            ->map(fn ($value) => trim($value))
            ->filter()
            ->unique(fn ($value) => mb_strtolower($value))
            ->values();

        if ($names->isEmpty()) {
            return;
        }

        foreach ($names as $name) {
            Permission::query()->firstOrCreate([
                'name' => $name,
                'guard_name' => $guard,
            ]);
        }

        app(PermissionRegistrar::class)->forgetCachedPermissions();
    }
}
