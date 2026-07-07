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
        'rental_payments.view',
        'rental_payments.process',
        'rental_payments.approve',
    ];

    public function up(): void
    {
        foreach ($this->permissions as $permissionName) {
            Permission::findOrCreate($permissionName, 'web');
        }

        $adminRoles = Roles::query()
            ->whereIn('name', ['Admin'])
            ->get();

        foreach ($adminRoles as $role) {
            $role->givePermissionTo($this->permissions);
        }

        $rentalRoles = Roles::query()
            ->whereIn('name', ['Apartment Manager'])
            ->get();

        foreach ($rentalRoles as $role) {
            $role->givePermissionTo([
                'rentals.view',
                'rentals.create',
                'rentals.update',
                'rentals.approve',
                'rentals.close',
            ]);
        }

        $financeRoles = Roles::query()
            ->whereIn('name', ['Accountant', 'Finance', 'FinanceManager', 'Finance Manager'])
            ->get();

        foreach ($financeRoles as $role) {
            $role->givePermissionTo([
                'rental_payments.view',
                'rental_payments.process',
                'rental_payments.approve',
            ]);
        }
    }

    public function down(): void
    {
        Roles::query()->get()->each(function (Roles $role): void {
            $role->revokePermissionTo($this->permissions);
        });

        Permission::query()
            ->whereIn('name', $this->permissions)
            ->where('guard_name', 'web')
            ->delete();
    }
};
