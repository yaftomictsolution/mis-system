<?php

namespace App\Http\Middleware;

use App\Services\SystemDataResetService;
use Closure;
use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\Response;

class BlockWritesDuringSystemReset
{
    public function __construct(private readonly SystemDataResetService $resetService) {}

    public function handle(Request $request, Closure $next): Response
    {
        if ($request->isMethodSafe() || $request->is('api/settings/system-reset/*')) {
            return $next($request);
        }

        if ($this->resetService->isWriteLocked()) {
            return response()->json([
                'message' => 'System data reset is in progress. Writes are temporarily locked.',
            ], 423, [
                'Retry-After' => '5',
                'Cache-Control' => 'no-store',
            ]);
        }

        return $next($request);
    }
}
