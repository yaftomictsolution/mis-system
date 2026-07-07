<?php

use App\Models\Roles;
use Illuminate\Database\Migrations\Migration;
use Spatie\Permission\Models\Permission;
use Spatie\Permission\PermissionRegistrar;

return new class extends Migration
{
    private const PERMISSIONS = [
        'material_requests.issue',
        'purchase_requests.approve',
        'purchase_requests.finance',
        'purchase_requests.receive',
        'asset_requests.approve',
        'asset_requests.issue',
    ];

    private const APPROVE_PERMISSIONS = [
        'purchase_requests.approve',
        'asset_requests.approve',
    ];

    private const ISSUE_PERMISSIONS = [
        'material_requests.issue',
        'purchase_requests.receive',
        'asset_requests.issue',
    ];

    public function up(): void
    {
        app(PermissionRegistrar::class)->forgetCachedPermissions();

        foreach (self::PERMISSIONS as $permissionName) {
            Permission::findOrCreate($permissionName, 'web');
        }

        Roles::query()
            ->where('name', 'Admin')
            ->get()
            ->each(fn (Roles $role) => $role->givePermissionTo(self::PERMISSIONS));

        Roles::query()
            ->whereHas('permissions', fn ($query) => $query->where('name', 'inventory.approve'))
            ->get()
            ->each(fn (Roles $role) => $role->givePermissionTo(self::APPROVE_PERMISSIONS));

        Roles::query()
            ->whereHas('permissions', fn ($query) => $query->where('name', 'inventory.issue'))
            ->get()
            ->each(fn (Roles $role) => $role->givePermissionTo(self::ISSUE_PERMISSIONS));

        app(PermissionRegistrar::class)->forgetCachedPermissions();
    }

    public function down(): void
    {
        app(PermissionRegistrar::class)->forgetCachedPermissions();

        Permission::query()
            ->where('guard_name', 'web')
            ->whereIn('name', self::PERMISSIONS)
            ->delete();

        app(PermissionRegistrar::class)->forgetCachedPermissions();
    }
};
