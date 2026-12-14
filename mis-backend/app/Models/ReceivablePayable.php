<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Factories\HasFactory;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\SoftDeletes;

class ReceivablePayable extends Model
{
    use HasFactory, SoftDeletes;

    protected $fillable = [
        'uuid',
        'entry_number',
        'entry_type',
        'person_company_name',
        'amount',
        'currency_code',
        'due_date',
        'payment_status',
        'notes',
        'created_by_user_id',
    ];

    protected $casts = [
        'due_date' => 'date',
        'amount' => 'decimal:2',
    ];
}
