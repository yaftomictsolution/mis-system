<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\SoftDeletes;

class ExpenseCategory extends Model
{
    use SoftDeletes;

    protected $fillable = [
        'uuid',
        'name',
        'description',
        'is_active',
        'created_by_user_id',
        'ledger_account_code',
    ];

    protected $casts = [
        'is_active' => 'boolean',
        'created_by_user_id' => 'integer',
    ];

    protected static function booted(): void
    {
        static::saving(function (ExpenseCategory $category): void {
            $category->name = self::normalizeName($category->name);
            $category->normalized_name = mb_strtolower($category->name);
        });
    }

    public static function normalizeName(mixed $value): string
    {
        return preg_replace('/\s+/u', ' ', trim((string) $value)) ?? '';
    }

    public function createdBy(): BelongsTo
    {
        return $this->belongsTo(User::class, 'created_by_user_id');
    }
}
