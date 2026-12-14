<?php

namespace App\Support;

use Illuminate\Validation\ValidationException;

final class AccountingMoney
{
    public static function cents(mixed $value): int
    {
        $value = is_float($value) ? number_format($value, 2, '.', '') : trim((string) ($value ?? '0'));
        if (! preg_match('/^(-?)(\d{1,12})(?:\.(\d{1,2}))?$/', $value, $match)) {
            throw ValidationException::withMessages(['amount' => 'Enter a valid amount with no more than two decimal places.']);
        }
        $amount = (int) $match[2] * 100 + (int) str_pad($match[3] ?? '', 2, '0');

        return ($match[1] ?? '') === '-' ? -$amount : $amount;
    }

    public static function decimal(int $cents): string
    {
        return ($cents < 0 ? '-' : '').intdiv(abs($cents), 100).'.'.str_pad((string) (abs($cents) % 100), 2, '0', STR_PAD_LEFT);
    }
}
