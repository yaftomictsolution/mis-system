<?php

namespace Database\Seeders;

use App\Models\CompanyAsset;
use App\Models\Employee;
use App\Models\Material;
use App\Models\MaterialRequest;
use App\Models\MaterialRequestItem;
use App\Models\Project;
use App\Models\ProjectContract;
use App\Models\PurchaseRequest;
use App\Models\PurchaseRequestItem;
use App\Models\StockMovement;
use App\Models\User;
use App\Models\Vendor;
use App\Models\Warehouse;
use App\Models\WarehouseMaterialStock;
use Illuminate\Database\Seeder;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;

class InventoryAssetsTestSeeder extends Seeder
{
    public function run(): void
    {
        $this->command->info('Starting Inventory & Assets Test Seeding...');

        // 1. Create Users with Roles
        $this->createUsersWithRoles();

        // 2. Create Master Data
        $this->createMasterData();

        // 3. Create Projects and Contracts
        $this->createProjectsAndContracts();

        // 4. Test Material Request Workflow
        $this->testMaterialRequestWorkflow();

        // 5. Test Purchase Request Workflow
        $this->testPurchaseRequestWorkflow();

        // 6. Test Asset Request Workflow
        $this->testAssetRequestWorkflow();

        $this->command->info('Inventory & Assets Test Seeding Completed!');
    }

    private function createUsersWithRoles(): void
    {
        $this->command->info('Creating users with roles...');

        // Get existing employees
        $employee1 = Employee::where('email', 'ahmad@example.com')->first();
        $employee2 = Employee::where('email', 'ali@example.com')->first();

        // Create Admin User
        $admin = User::firstOrCreate(
            ['email' => 'admin@mis-system.com'],
            [
                'uuid' => Str::uuid(),
                'name' => 'System Admin',
                'full_name' => 'System Administrator',
                'phone' => '0799999999',
                'password' => bcrypt('admin123'),
                'status' => 'active',
            ]
        );
        $admin->assignRole('Admin');

        // Create Storekeeper User
        $storekeeper = User::firstOrCreate(
            ['email' => 'storekeeper@mis-system.com'],
            [
                'uuid' => Str::uuid(),
                'name' => 'Store Keeper',
                'full_name' => 'Warehouse Storekeeper',
                'phone' => '0799999998',
                'password' => bcrypt('store123'),
                'status' => 'active',
            ]
        );
        $storekeeper->assignRole('Storekeeper');

        // Create Procurement Officer User
        $procurement = User::firstOrCreate(
            ['email' => 'procurement@mis-system.com'],
            [
                'uuid' => Str::uuid(),
                'name' => 'Procurement Officer',
                'full_name' => 'Procurement Officer',
                'phone' => '0799999997',
                'password' => bcrypt('procure123'),
                'status' => 'active',
            ]
        );
        $procurement->assignRole('ProcurementOfficer');

        // Create Project Manager User
        $projectManager = User::firstOrCreate(
            ['email' => 'pm@mis-system.com'],
            [
                'uuid' => Str::uuid(),
                'name' => 'Project Manager',
                'full_name' => 'Project Manager',
                'phone' => '0799999996',
                'password' => bcrypt('pm123'),
                'status' => 'active',
            ]
        );
        $projectManager->assignRole('ProjectManager');

        $this->command->info('Users created successfully.');
    }

    private function createMasterData(): void
    {
        $this->command->info('Creating master data...');

        // Create Warehouses
        $warehouse1 = Warehouse::firstOrCreate(
            ['name' => 'Main Warehouse'],
            [
                'uuid' => Str::uuid(),
                'location' => 'Kabul Industrial Area',
                'status' => 'active',
            ]
        );

        $warehouse2 = Warehouse::firstOrCreate(
            ['name' => 'Site Warehouse'],
            [
                'uuid' => Str::uuid(),
                'location' => 'Project Site A',
                'status' => 'active',
            ]
        );

        // Create Vendors
        $vendor1 = Vendor::firstOrCreate(
            ['name' => 'Building Materials Co.'],
            [
                'uuid' => Str::uuid(),
                'partner_type' => 'supplier',
                'phone' => '0788888888',
                'email' => 'info@buildingmaterials.com',
                'address' => 'Kabul',
                'status' => 'active',
            ]
        );

        $vendor2 = Vendor::firstOrCreate(
            ['name' => 'Tech Equipment Ltd.'],
            [
                'uuid' => Str::uuid(),
                'partner_type' => 'supplier',
                'phone' => '0788888889',
                'email' => 'info@techequip.com',
                'address' => 'Herat',
                'status' => 'active',
            ]
        );

        // Create Materials
        $cement = Material::firstOrCreate(
            ['name' => 'Portland Cement'],
            [
                'uuid' => Str::uuid(),
                'material_type' => 'Construction Material',
                'unit' => 'bag',
                'quantity' => 1000,
                'reference_unit_price' => 50.00,
                'supplier_id' => $vendor1->id,
                'min_stock_level' => 100,
                'status' => 'active',
            ]
        );

        $steel = Material::firstOrCreate(
            ['name' => 'Steel Reinforcement'],
            [
                'uuid' => Str::uuid(),
                'material_type' => 'Construction Material',
                'unit' => 'ton',
                'quantity' => 50,
                'reference_unit_price' => 800.00,
                'supplier_id' => $vendor1->id,
                'min_stock_level' => 10,
                'status' => 'active',
            ]
        );

        $sand = Material::firstOrCreate(
            ['name' => 'Construction Sand'],
            [
                'uuid' => Str::uuid(),
                'material_type' => 'Construction Material',
                'unit' => 'cubic_meter',
                'quantity' => 200,
                'reference_unit_price' => 30.00,
                'supplier_id' => $vendor1->id,
                'min_stock_level' => 50,
                'status' => 'active',
            ]
        );

        // Create Company Assets
        $excavator = CompanyAsset::firstOrCreate(
            ['asset_code' => 'ASSET-001'],
            [
                'uuid' => Str::uuid(),
                'asset_name' => 'Caterpillar Excavator',
                'asset_type' => 'Heavy Equipment',
                'quantity' => 2,
                'allocated_quantity' => 0,
                'maintenance_quantity' => 0,
                'damaged_quantity' => 0,
                'retired_quantity' => 0,
                'supplier_id' => $vendor2->id,
                'serial_no' => 'CAT-EXC-2024-001',
                'status' => 'available',
                'current_warehouse_id' => $warehouse1->id,
            ]
        );

        $laptop = CompanyAsset::firstOrCreate(
            ['asset_code' => 'ASSET-002'],
            [
                'uuid' => Str::uuid(),
                'asset_name' => 'Dell Laptop',
                'asset_type' => 'IT Equipment',
                'quantity' => 10,
                'allocated_quantity' => 0,
                'maintenance_quantity' => 0,
                'damaged_quantity' => 0,
                'retired_quantity' => 0,
                'supplier_id' => $vendor2->id,
                'serial_no' => 'DELL-LAP-2024-001',
                'status' => 'available',
                'current_warehouse_id' => $warehouse1->id,
            ]
        );

        // Create Warehouse Material Stock
        WarehouseMaterialStock::firstOrCreate(
            [
                'warehouse_id' => $warehouse1->id,
                'material_id' => $cement->id,
            ],
            [
                'uuid' => Str::uuid(),
                'qty_on_hand' => 500,
                'qty_reserved' => 0,
                'qty_available' => 500,
            ]
        );

        WarehouseMaterialStock::firstOrCreate(
            [
                'warehouse_id' => $warehouse1->id,
                'material_id' => $steel->id,
            ],
            [
                'uuid' => Str::uuid(),
                'qty_on_hand' => 25,
                'qty_reserved' => 0,
                'qty_available' => 25,
            ]
        );

        WarehouseMaterialStock::firstOrCreate(
            [
                'warehouse_id' => $warehouse1->id,
                'material_id' => $sand->id,
            ],
            [
                'uuid' => Str::uuid(),
                'qty_on_hand' => 100,
                'qty_reserved' => 0,
                'qty_available' => 100,
            ]
        );

        $this->command->info('Master data created successfully.');
    }

    private function createProjectsAndContracts(): void
    {
        $this->command->info('Creating projects and contracts...');

        $vendor = Vendor::where('name', 'Building Materials Co.')->first();

        // Create Project
        $project = Project::firstOrCreate(
            ['name' => 'Kabul Residential Complex'],
            [
                'uuid' => Str::uuid(),
                'location' => 'Kabul, District 5',
                'status' => 'active',
                'start_date' => now()->subMonths(6),
                'end_date' => now()->addMonths(18),
            ]
        );

        // Create Main Contract
        $mainContract = ProjectContract::firstOrCreate(
            [
                'contract_number' => 'CONT-2024-001',
                'project_id' => $project->id,
            ],
            [
                'uuid' => Str::uuid(),
                'contract_role' => 'main',
                'project_id' => $project->id,
                'contractor_id' => $vendor->id,
                'contractor_name' => $vendor->name,
                'scope_type' => 'Construction',
                'scope_description' => 'Main construction contract for residential complex',
                'contract_amount' => 5000000.00,
                'currency_code' => 'USD',
                'retention_percent' => 5.00,
                'advance_amount' => 500000.00,
                'paid_amount' => 2000000.00,
                'payable_amount' => 2500000.00,
                'progress_percent' => 40.00,
                'status' => 'active',
                'start_date' => now()->subMonths(6),
                'end_date' => now()->addMonths(18),
            ]
        );

        // Create Subcontract
        $subContract = ProjectContract::firstOrCreate(
            [
                'contract_number' => 'SUB-2024-001',
                'project_id' => $project->id,
            ],
            [
                'uuid' => Str::uuid(),
                'contract_role' => 'sub',
                'parent_contract_id' => $mainContract->id,
                'project_id' => $project->id,
                'contractor_id' => $vendor->id,
                'contractor_name' => $vendor->name,
                'scope_type' => 'Electrical Works',
                'scope_description' => 'Electrical installation and wiring',
                'contract_amount' => 500000.00,
                'currency_code' => 'USD',
                'retention_percent' => 5.00,
                'advance_amount' => 50000.00,
                'paid_amount' => 200000.00,
                'payable_amount' => 250000.00,
                'progress_percent' => 40.00,
                'status' => 'active',
                'start_date' => now()->subMonths(5),
                'end_date' => now()->addMonths(12),
            ]
        );

        $this->command->info('Projects and contracts created successfully.');
    }

    private function testMaterialRequestWorkflow(): void
    {
        $this->command->info('Testing Material Request Workflow...');

        $warehouse = Warehouse::where('name', 'Main Warehouse')->first();
        $project = Project::where('name', 'Kabul Residential Complex')->first();
        $employee = Employee::first(); // Use first available employee
        $cement = Material::where('name', 'Portland Cement')->first();
        $steel = Material::where('name', 'Steel Reinforcement')->first();

        // Create Material Request
        $materialRequest = MaterialRequest::create([
            'uuid' => Str::uuid(),
            'request_no' => 'MR-' . date('Ym') . '0001',
            'project_id' => $project->id,
            'warehouse_id' => $warehouse->id,
            'requested_by_employee_id' => $employee->id,
            'status' => 'pending',
            'requested_at' => now(),
        ]);

        // Add Material Request Items
        $item1 = MaterialRequestItem::create([
            'uuid' => Str::uuid(),
            'material_request_id' => $materialRequest->id,
            'material_id' => $cement->id,
            'quantity_requested' => 100,
            'unit' => 'bag',
            'quantity_approved' => 0,
            'quantity_issued' => 0,
        ]);

        $item2 = MaterialRequestItem::create([
            'uuid' => Str::uuid(),
            'material_request_id' => $materialRequest->id,
            'material_id' => $steel->id,
            'quantity_requested' => 5,
            'unit' => 'ton',
            'quantity_approved' => 0,
            'quantity_issued' => 0,
        ]);

        // Simulate Approval
        $admin = User::where('email', 'admin@mis-system.com')->first();
        $materialRequest->update([
            'status' => 'approved',
            'approved_by_user_id' => $admin->id,
            'approved_at' => now(),
        ]);

        $item1->update(['quantity_approved' => 100]);
        $item2->update(['quantity_approved' => 5]);

        // Simulate Issuance and Stock Movement
        $storekeeper = User::where('email', 'storekeeper@mis-system.com')->first();

        // Create stock movements for issued materials
        StockMovement::create([
            'uuid' => Str::uuid(),
            'material_id' => $cement->id,
            'warehouse_id' => $warehouse->id,
            'project_id' => $project->id,
            'material_request_item_id' => $item1->id,
            'quantity' => -100, // Negative for issue
            'movement_type' => 'issue',
            'reference_type' => 'Material Request',
            'reference_no' => $materialRequest->request_no,
            'approved_by_user_id' => $admin->id,
            'issued_by_user_id' => $storekeeper->id,
            'movement_date' => now(),
        ]);

        StockMovement::create([
            'uuid' => Str::uuid(),
            'material_id' => $steel->id,
            'warehouse_id' => $warehouse->id,
            'project_id' => $project->id,
            'material_request_item_id' => $item2->id,
            'quantity' => -5, // Negative for issue
            'movement_type' => 'issue',
            'reference_type' => 'Material Request',
            'reference_no' => $materialRequest->request_no,
            'approved_by_user_id' => $admin->id,
            'issued_by_user_id' => $storekeeper->id,
            'movement_date' => now(),
        ]);

        // Update warehouse stock
        $warehouseStock1 = WarehouseMaterialStock::where('warehouse_id', $warehouse->id)
            ->where('material_id', $cement->id)->first();
        if ($warehouseStock1) {
            $warehouseStock1->quantity -= 100;
            $warehouseStock1->save();
        }

        $warehouseStock2 = WarehouseMaterialStock::where('warehouse_id', $warehouse->id)
            ->where('material_id', $steel->id)->first();
        if ($warehouseStock2) {
            $warehouseStock2->quantity -= 5;
            $warehouseStock2->save();
        }

        // Complete the request
        $materialRequest->update([
            'status' => 'issued',
            'issued_by_user_id' => $storekeeper->id,
            'issued_at' => now(),
        ]);

        $item1->update(['quantity_issued' => 100]);
        $item2->update(['quantity_issued' => 5]);

        $this->command->info('Material Request Workflow tested successfully.');
    }

    private function testPurchaseRequestWorkflow(): void
    {
        $this->command->info('Testing Purchase Request Workflow...');

        $warehouse = Warehouse::where('name', 'Main Warehouse')->first();
        $project = Project::where('name', 'Kabul Residential Complex')->first();
        $vendor = Vendor::where('name', 'Building Materials Co.')->first();
        $employee = Employee::first(); // Use first available employee
        $cement = Material::where('name', 'Portland Cement')->first();

        // Create Purchase Request
        $purchaseRequest = PurchaseRequest::create([
            'uuid' => Str::uuid(),
            'request_no' => 'PR-' . date('Ym') . '0001',
            'request_type' => 'material',
            'project_id' => $project->id,
            'warehouse_id' => $warehouse->id,
            'vendor_id' => $vendor->id,
            'requested_by_employee_id' => $employee->id,
            'status' => 'pending',
            'requested_at' => now(),
        ]);

        // Add Purchase Request Items
        PurchaseRequestItem::create([
            'uuid' => Str::uuid(),
            'purchase_request_id' => $purchaseRequest->id,
            'material_id' => $cement->id,
            'quantity_requested' => 500,
            'unit' => 'bag',
            'unit_price' => 50.00,
            'total_price' => 25000.00,
        ]);

        // Simulate Approval
        $admin = User::where('email', 'admin@mis-system.com')->first();
        $purchaseRequest->update([
            'status' => 'approved',
            'approved_by_user_id' => $admin->id,
            'approved_at' => now(),
        ]);

        // Simulate Receiving and Stock Movement
        $procurement = User::where('email', 'procurement@mis-system.com')->first();

        StockMovement::create([
            'uuid' => Str::uuid(),
            'material_id' => $cement->id,
            'warehouse_id' => $warehouse->id,
            'quantity' => 500, // Positive for receipt
            'movement_type' => 'receipt',
            'reference_type' => 'Purchase Request',
            'reference_no' => $purchaseRequest->request_no,
            'approved_by_user_id' => $admin->id,
            'issued_by_user_id' => $procurement->id,
            'movement_date' => now(),
        ]);

        // Update warehouse stock
        $warehouseStock = WarehouseMaterialStock::where('warehouse_id', $warehouse->id)
            ->where('material_id', $cement->id)->first();
        if ($warehouseStock) {
            $warehouseStock->quantity += 500;
            $warehouseStock->save();
        }

        // Complete the request
        $purchaseRequest->update([
            'status' => 'received',
            'received_by_user_id' => $procurement->id,
            'received_at' => now(),
        ]);

        $this->command->info('Purchase Request Workflow tested successfully.');
    }

    private function testAssetRequestWorkflow(): void
    {
        $this->command->info('Testing Asset Request Workflow...');

        $warehouse = Warehouse::where('name', 'Main Warehouse')->first();
        $project = Project::where('name', 'Kabul Residential Complex')->first();
        $employee = Employee::first(); // Use first available employee
        $excavator = CompanyAsset::where('asset_code', 'ASSET-001')->first();

        // Create Asset Request
        $assetRequest = \App\Models\AssetRequest::create([
            'uuid' => Str::uuid(),
            'request_no' => 'AR-' . date('Ym') . '0001',
            'project_id' => $project->id,
            'requested_by_employee_id' => $employee->id,
            'requested_asset_id' => $excavator->id,
            'asset_type' => $excavator->asset_type,
            'quantity_requested' => 1,
            'quantity_allocated' => 0,
            'status' => 'pending',
            'requested_at' => now(),
        ]);

        // Simulate Approval
        $admin = User::where('email', 'admin@mis-system.com')->first();
        $assetRequest->update([
            'status' => 'approved',
            'approved_by_user_id' => $admin->id,
            'approved_at' => now(),
        ]);

        // Simulate Allocation
        $storekeeper = User::where('email', 'storekeeper@mis-system.com')->first();

        // Update asset quantities
        $excavator->allocated_quantity += 1;
        $excavator->current_project_id = $project->id;
        $excavator->current_employee_id = $employee->id;
        $excavator->save();

        // Create asset assignment
        \App\Models\AssetAssignment::create([
            'uuid' => Str::uuid(),
            'asset_request_id' => $assetRequest->id,
            'asset_id' => $excavator->id,
            'project_id' => $project->id,
            'employee_id' => $employee->id,
            'quantity' => 1,
            'assigned_at' => now(),
            'assigned_by_user_id' => $storekeeper->id,
        ]);

        // Complete the request
        $assetRequest->update([
            'status' => 'allocated',
            'quantity_allocated' => 1,
            'allocated_by_user_id' => $storekeeper->id,
            'allocated_at' => now(),
        ]);

        $this->command->info('Asset Request Workflow tested successfully.');
    }
}