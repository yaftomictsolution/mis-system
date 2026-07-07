<?php

use App\Models\Roles;
use Illuminate\Database\Migrations\Migration;
use Spatie\Permission\Models\Permission;

return new class extends Migration
{
    private array $permissions = [
        'rentals.view',
        'rentals.create',
        'rentals.update',
        'rentals.approve',
        'rentals.close',
    ];

    public function up(): void
    {
        foreach ($this->permissions as $permissionName) {
            Permission::findOrCreate($permissionName, 'web');
        }

        Roles::query()
            ->whereIn('name', ['Apartment Manager', 'ApartmentManager'])
            ->get()
            ->each(fn (Roles $role) => $role->givePermissionTo($this->permissions));
    }

    public function down(): void
    {
        Roles::query()
            ->whereIn('name', ['Apartment Manager', 'ApartmentManager'])
            ->get()
            ->each(fn (Roles $role) => $role->revokePermissionTo($this->permissions));
    }
};
