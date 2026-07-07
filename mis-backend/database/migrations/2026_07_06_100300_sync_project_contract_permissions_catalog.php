<?php

use App\Models\Roles;
use Illuminate\Database\Migrations\Migration;
use Spatie\Permission\Models\Permission;
use Spatie\Permission\PermissionRegistrar;

return new class extends Migration
{
    private const PERMISSIONS = [
        'project_contracts.view',
        'project_contracts.create',
        'project_contracts.update',
        'project_contracts.delete',
        'project_contracts.pay',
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
            ->whereHas('permissions', fn ($query) => $query->whereIn('name', ['projects.view', 'inventory.view']))
            ->get()
            ->each(fn (Roles $role) => $role->givePermissionTo(['project_contracts.view']));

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
