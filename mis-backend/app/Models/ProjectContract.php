<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\HasMany;
use Illuminate\Database\Eloquent\SoftDeletes;

class ProjectContract extends Model
{
    use SoftDeletes;

    protected $fillable = [
        'uuid',
        'contract_number',
        'contract_role',
        'parent_contract_id',
        'project_id',
        'township_id',
        'apartment_id',
        'contractor_id',
        'contractor_name',
        'scope_type',
        'scope_description',
        'contract_amount',
        'currency_code',
        'retention_percent',
        'advance_amount',
        'paid_amount',
        'payable_amount',
        'progress_percent',
        'status',
        'start_date',
        'end_date',
        'notes',
        'attachments',
    ];

    protected $casts = [
        'contract_amount' => 'decimal:2',
        'retention_percent' => 'decimal:2',
        'advance_amount' => 'decimal:2',
        'paid_amount' => 'decimal:2',
        'payable_amount' => 'decimal:2',
        'progress_percent' => 'decimal:2',
        'start_date' => 'date',
        'end_date' => 'date',
        'attachments' => 'array',
    ];

    public function parentContract(): BelongsTo
    {
        return $this->belongsTo(ProjectContract::class, 'parent_contract_id');
    }

    public function childContracts(): HasMany
    {
        return $this->hasMany(ProjectContract::class, 'parent_contract_id');
    }

    public function project(): BelongsTo
    {
        return $this->belongsTo(Project::class, 'project_id');
    }

    public function township(): BelongsTo
    {
        return $this->belongsTo(Township::class, 'township_id');
    }

    public function apartment(): BelongsTo
    {
        return $this->belongsTo(Apartment::class, 'apartment_id');
    }

    public function contractor(): BelongsTo
    {
        return $this->belongsTo(Vendor::class, 'contractor_id');
    }

    public function payments(): HasMany
    {
        return $this->hasMany(ProjectContractPayment::class, 'project_contract_id');
    }
}
