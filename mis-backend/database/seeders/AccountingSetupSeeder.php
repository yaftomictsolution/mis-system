<?php

namespace Database\Seeders;

use Illuminate\Database\Seeder;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;

class AccountingSetupSeeder extends Seeder
{
    public function run(): void
    {
        $groups = [
            'asset' => ['1100' => 'Cash', '1110' => 'Bank', '1200' => 'Customer Receivables', '1250' => 'Tax Withheld by Customers Receivable', '1300' => 'Materials Inventory', '1400' => 'Land', '1500' => 'Construction Work in Progress', '1600' => 'Completed Apartments', '1700' => 'Equipment and Vehicles', '1800' => 'Supplier and Contractor Advances', '1900' => 'Employee Advances', '1950' => 'Unclassified Transactions - Review Required'],
            'liability' => ['2100' => 'Supplier Payables', '2200' => 'Customer Advances', '2300' => 'Municipality Payable', '2400' => 'Employee Payable', '2500' => 'Taxes Payable', '2600' => 'Loans and Financing', '2700' => 'Goods Received Not Invoiced'],
            'equity' => ['3100' => 'Owner Capital', '3200' => 'Retained Earnings', '3900' => 'Opening Balance Equity'],
            'revenue' => ['4100' => 'Apartment Sales Revenue', '4200' => 'Shop Sales Revenue', '4300' => 'Rental Income', '4900' => 'Other Income'],
            'expense' => ['5100' => 'Apartment Cost of Sales', '5200' => 'Salaries', '5300' => 'Marketing', '5400' => 'Utilities', '5500' => 'Transportation', '5600' => 'Office Expenses', '5700' => 'Legal and Professional', '5800' => 'Maintenance', '5900' => 'Other Operating Expenses'],
        ];
        foreach ($groups as $type => $accounts) {
            foreach ($accounts as $code => $name) {
                DB::table('ledger_accounts')->insertOrIgnore(['uuid' => (string) Str::uuid(), 'code' => (string) $code, 'name' => $name, 'type' => $type, 'is_active' => true, 'created_at' => now(), 'updated_at' => now()]);
            }
        }
        foreach (['1210' => ['Seller Recoveries', 'asset'], '1750' => ['Accumulated Depreciation', 'asset'], '2800' => ['Resale Seller Payable', 'liability'], '2810' => ['Contractor Retention Payable', 'liability'], '2900' => ['Customer Refunds Payable', 'liability'], '4400' => ['Sales Commission Income', 'revenue'], '4950' => ['Foreign Exchange Gain', 'revenue'], '5150' => ['Construction Expense', 'expense'], '5850' => ['Depreciation Expense', 'expense'], '5950' => ['Foreign Exchange Loss', 'expense'], '5960' => ['Business Receipts Tax Expense', 'expense'], '5970' => ['Profit Tax Expense', 'expense']] as $code => [$name, $type]) {
            DB::table('ledger_accounts')->insertOrIgnore(['uuid' => (string) Str::uuid(), 'code' => $code, 'name' => $name, 'type' => $type, 'is_active' => true, 'created_at' => now(), 'updated_at' => now()]);
        }
        if (! DB::table('accounting_periods')->exists()) {
            DB::table('accounting_periods')->insert(['uuid' => (string) Str::uuid(), 'name' => (string) now()->year, 'start_date' => now()->startOfYear()->toDateString(), 'end_date' => now()->endOfYear()->toDateString(), 'status' => 'open', 'created_at' => now(), 'updated_at' => now()]);
        }
    }
}
