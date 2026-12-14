<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\HasMany;
use Illuminate\Database\Eloquent\Relations\HasOne;
use Illuminate\Database\Eloquent\SoftDeletes;

class Apartment extends Model
{
    use SoftDeletes;

    protected $table = 'apartments';

    protected $fillable = [
        'uuid',
        'project_id',
        'township_id',
        'current_owner_sale_id',
        'apartment_code',
        'total_price',
        'usage_type',
        'block_number',
        'building_number',
        'block_name',
        'phase',
        'unit_number',
        'floor_number',
        'bedrooms',
        'halls',
        'bathrooms',
        'kitchens',
        'balcony',
        'area_sqm',
        'apartment_shape',
        'corridor',
        'north_boundary',
        'south_boundary',
        'east_boundary',
        'west_boundary',
        'status',
        'qr_code',
        'additional_info',
    ];

    protected $casts = [
        'total_price' => 'float',
        'current_owner_sale_id' => 'integer',
        'bedrooms' => 'integer',
        'halls' => 'integer',
        'bathrooms' => 'integer',
        'kitchens' => 'integer',
        'balcony' => 'boolean',
        'area_sqm' => 'float',
        'updated_at' => 'datetime',
        'deleted_at' => 'datetime',
    ];

    public function project(): BelongsTo
    {
        return $this->belongsTo(Project::class, 'project_id');
    }

    public function township(): BelongsTo
    {
        return $this->belongsTo(Township::class, 'township_id');
    }

    public function currentOwnerSale(): BelongsTo
    {
        return $this->belongsTo(ApartmentSale::class, 'current_owner_sale_id');
    }

    public function rentals(): HasMany
    {
        return $this->hasMany(ApartmentRental::class, 'apartment_id');
    }

    public function documents(): HasMany
    {
        return $this->hasMany(Document::class, 'reference_id')
            ->where('module', 'apartment');
    }

    public function qrAccessToken(): HasOne
    {
        return $this->hasOne(ApartmentQrAccessToken::class, 'apartment_id');
    }

    public function assignmentHistories(): HasMany
    {
        return $this->hasMany(ApartmentAssignmentHistory::class, 'apartment_id');
    }
}
