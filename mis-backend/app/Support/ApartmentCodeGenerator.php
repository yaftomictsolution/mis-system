<?php

namespace App\Support;

use App\Models\Apartment;

final class ApartmentCodeGenerator
{
    private const PREFIX = 'APT-';
    private const MIN_CODE = 10000;
    private const MAX_CODE = 99999;
    private const MAX_ATTEMPTS = 50;

    public static function normalize(?string $code): string
    {
        return strtoupper(trim((string) $code));
    }

    public static function ensureUnique(?string $preferredCode, ?string $excludeUuid = null): string
    {
        $normalized = self::normalize($preferredCode);
        if ($normalized !== '' && !self::exists($normalized, $excludeUuid)) {
            return $normalized;
        }

        return self::generateUnique($excludeUuid);
    }

    public static function generateUnique(?string $excludeUuid = null): string
    {
        for ($attempt = 0; $attempt < self::MAX_ATTEMPTS; $attempt += 1) {
            $candidate = self::randomNumericCode();
            if (!self::exists($candidate, $excludeUuid)) {
                return $candidate;
            }
        }

        return self::fallbackNumericCode($excludeUuid);
    }

    private static function exists(string $code, ?string $excludeUuid = null): bool
    {
        $query = Apartment::withTrashed()->where('apartment_code', $code);

        if ($excludeUuid) {
            $query->where('uuid', '!=', $excludeUuid);
        }

        return $query->exists();
    }

    private static function randomNumericCode(): string
    {
        return self::format(random_int(self::MIN_CODE, self::MAX_CODE));
    }

    private static function fallbackNumericCode(?string $excludeUuid = null): string
    {
        $base = (int) substr((string) round(microtime(true) * 1000000), -5);
        $candidate = max(self::MIN_CODE, $base);

        while (self::exists(self::format($candidate), $excludeUuid)) {
            $candidate += 1;

            if ($candidate > self::MAX_CODE) {
                $candidate = self::MIN_CODE;
            }
        }

        return self::format($candidate);
    }

    private static function format(int $value): string
    {
        return self::PREFIX . (string) $value;
    }
}
