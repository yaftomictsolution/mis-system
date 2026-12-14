<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\HasMany;
use Illuminate\Database\Eloquent\SoftDeletes;

class Vendor extends Model
{
    use SoftDeletes;

    protected $table = 'vendors';

    protected $fillable = [
        'uuid',
        'name',
        'partner_type',
        'phone',
        'email',
        'taxpayer_id',
        'has_valid_business_license',
        'business_license_expires_at',
        'tax_purchase_category',
        'address',
        'status',
    ];

    protected function casts(): array
    {
        return [
            'has_valid_business_license' => 'boolean',
            'business_license_expires_at' => 'date',
        ];
    }

    public function materials(): HasMany
    {
        return $this->hasMany(Material::class, 'supplier_id');
    }

    public function assets(): HasMany
    {
        return $this->hasMany(CompanyAsset::class, 'supplier_id');
    }

    public function projectContracts(): HasMany
    {
        return $this->hasMany(ProjectContract::class, 'contractor_id');
    }
}
