<?php

$normalizeOrigin = static function (?string $origin): ?string {
    $origin = trim((string) $origin);

    if ($origin === '') {
        return null;
    }

    return rtrim($origin, '/');
};

$configuredOrigins = array_merge(
    [env('APP_FRONTEND_URL', 'http://localhost:3000')],
    explode(',', (string) env('APP_FRONTEND_URLS', ''))
);

return [
    'paths' => ['api/*'],
    'allowed_methods' => ['*'],
    'allowed_origins' => array_values(array_unique(array_filter(array_map($normalizeOrigin, [
        ...$configuredOrigins,
        'http://localhost:3000',
        'http://127.0.0.1:3000',
    ])))),
    'allowed_headers' => ['*'],
    'exposed_headers' => ['Content-Disposition', 'Content-Type'],
    'supports_credentials' => true, // Bearer token
];
