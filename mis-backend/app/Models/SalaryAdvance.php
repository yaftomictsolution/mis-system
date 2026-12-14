<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\SoftDeletes;

class SalaryAdvance extends Model
{
    use SoftDeletes;

    protected $table = 'salary_advances';

    protected $fillable = [
        'uuid',
        'employee_id',
        'amount',
        'currency_code',
        'deducted_amount',
        'remaining_amount',
        'user_id',
        'reason',
        'status',
        'account_id',
        'account_transaction_id',
        'payment_currency_code',
        'exchange_rate_snapshot',
        'advance_account_amount',
        'paid_at',
    ];

    protected $casts = [
        'employee_id' => 'integer',
        'amount' => 'decimal:2',
        'deducted_amount' => 'decimal:2',
        'remaining_amount' => 'decimal:2',
        'user_id' => 'integer',
        'account_id' => 'integer',
        'account_transaction_id' => 'integer',
        'exchange_rate_snapshot' => 'decimal:6',
        'advance_account_amount' => 'decimal:2',
        'paid_at' => 'datetime',
    ];

    public function employee(): BelongsTo
    {
        return $this->belongsTo(Employee::class, 'employee_id')->withTrashed();
    }

    public function user(): BelongsTo
    {
        return $this->belongsTo(User::class, 'user_id');
    }

    public function deductions()
    {
        return $this->hasMany(SalaryAdvanceDeduction::class, 'salary_advance_id');
    }

    public function account(): BelongsTo
    {
        return $this->belongsTo(Account::class, 'account_id')->withTrashed();
    }

    public function accountTransaction(): BelongsTo
    {
        return $this->belongsTo(AccountTransaction::class, 'account_transaction_id');
    }
}
