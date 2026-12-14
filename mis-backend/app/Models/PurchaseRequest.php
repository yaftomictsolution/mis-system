<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\HasMany;
use Illuminate\Database\Eloquent\SoftDeletes;

class PurchaseRequest extends Model
{
    use SoftDeletes;

    public function procurementFingerprint(): string
    {
        return hash('sha256', json_encode([$this->project_id, $this->warehouse_id, $this->vendor_id,
            $this->items()->orderBy('uuid')->get(['uuid', 'item_kind', 'material_id', 'asset_name', 'quantity_requested', 'estimated_unit_price'])->toArray()]));
    }

    protected $fillable = [
        'uuid',
        'request_no',
        'request_type',
        'source_material_request_id',
        'project_id',
        'warehouse_id',
        'vendor_id',
        'requested_by_employee_id',
        'status',
        'approved_by_user_id',
        'approved_at',
        'payment_processed_by_user_id',
        'payment_processed_at',
        'payment_account_id',
        'payment_account_transaction_id',
        'payment_amount',
        'payment_currency_code',
        'payment_exchange_rate_snapshot',
        'payment_account_amount',
        'payment_slip_no',
        'payment_notes',
        'received_by_user_id',
        'received_at',
        'purchase_receipt_no',
        'requested_at',
        'notes',
    ];

    protected $casts = [
        'procurement_review_required' => 'boolean',
        'procurement_reviewed_at' => 'datetime',
        'request_type' => 'string',
        'source_material_request_id' => 'integer',
        'project_id' => 'integer',
        'warehouse_id' => 'integer',
        'vendor_id' => 'integer',
        'requested_by_employee_id' => 'integer',
        'approved_by_user_id' => 'integer',
        'payment_processed_by_user_id' => 'integer',
        'payment_account_id' => 'integer',
        'payment_account_transaction_id' => 'integer',
        'payment_amount' => 'decimal:2',
        'payment_exchange_rate_snapshot' => 'decimal:6',
        'payment_account_amount' => 'decimal:2',
        'received_by_user_id' => 'integer',
        'approved_at' => 'datetime',
        'payment_processed_at' => 'datetime',
        'received_at' => 'datetime',
        'requested_at' => 'datetime',
    ];

    public function sourceMaterialRequest(): BelongsTo
    {
        return $this->belongsTo(MaterialRequest::class, 'source_material_request_id')->withTrashed();
    }

    public function project(): BelongsTo
    {
        return $this->belongsTo(Project::class)->withTrashed();
    }

    public function warehouse(): BelongsTo
    {
        return $this->belongsTo(Warehouse::class)->withTrashed();
    }

    public function vendor(): BelongsTo
    {
        return $this->belongsTo(Vendor::class)->withTrashed();
    }

    public function requestedByEmployee(): BelongsTo
    {
        return $this->belongsTo(Employee::class, 'requested_by_employee_id')->withTrashed();
    }

    public function approvedByUser(): BelongsTo
    {
        return $this->belongsTo(User::class, 'approved_by_user_id')->withTrashed();
    }

    public function receivedByUser(): BelongsTo
    {
        return $this->belongsTo(User::class, 'received_by_user_id')->withTrashed();
    }

    public function paymentProcessedByUser(): BelongsTo
    {
        return $this->belongsTo(User::class, 'payment_processed_by_user_id')->withTrashed();
    }

    public function paymentAccount(): BelongsTo
    {
        return $this->belongsTo(Account::class, 'payment_account_id')->withTrashed();
    }

    public function paymentAccountTransaction(): BelongsTo
    {
        return $this->belongsTo(AccountTransaction::class, 'payment_account_transaction_id');
    }

    public function items(): HasMany
    {
        return $this->hasMany(PurchaseRequestItem::class)->orderBy('id');
    }
}
