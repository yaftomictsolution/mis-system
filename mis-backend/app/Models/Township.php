<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\HasMany;
use Illuminate\Database\Eloquent\SoftDeletes;

class Township extends Model
{
    use SoftDeletes;

    protected $fillable = [
        'uuid',
        'project_id',
        'code',
        'name',
        'location',
        'status',
        'notes',
    ];

    public function project(): BelongsTo
    {
        return $this->belongsTo(Project::class, 'project_id');
    }

    public function apartments(): HasMany
    {
        return $this->hasMany(Apartment::class, 'township_id');
    }

    public function projectContracts(): HasMany
    {
        return $this->hasMany(ProjectContract::class, 'township_id');
    }
}
