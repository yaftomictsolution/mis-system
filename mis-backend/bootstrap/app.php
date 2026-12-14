<?php

use App\Http\Middleware\BlockWritesDuringSystemReset;
use App\Http\Middleware\RequireAnyPermission;
use App\Http\Middleware\RestrictCustomerInternalApiAccess;
use Illuminate\Auth\AuthenticationException;
use Illuminate\Console\Scheduling\Schedule;
use Illuminate\Foundation\Application;
use Illuminate\Foundation\Configuration\Exceptions;
use Illuminate\Foundation\Configuration\Middleware;
use Illuminate\Http\Request;

return Application::configure(basePath: dirname(__DIR__))
    ->withRouting(
        web: __DIR__.'/../routes/web.php',
        api: __DIR__.'/../routes/api.php',
        commands: __DIR__.'/../routes/console.php',
        health: '/up',
    )
    ->withMiddleware(function (Middleware $middleware): void {
        $middleware->append(BlockWritesDuringSystemReset::class);

        $middleware->alias([
            'internal.user.only' => RestrictCustomerInternalApiAccess::class,
            'any.permission' => RequireAnyPermission::class,
        ]);

        $middleware->redirectGuestsTo(function (Request $request): ?string {
            if ($request->is('api/*') || $request->expectsJson()) {
                return null;
            }

            return rtrim((string) env('APP_FRONTEND_URL', 'https://app.yaftom.com'), '/').'/login';
        });
    })
    ->withSchedule(function (Schedule $schedule): void {
        $days = max(1, (int) env('CRM_REMINDER_DAYS_BEFORE_DUE', 10));
        $time = (string) env('CRM_REMINDER_DAILY_AT', '09:00');

        $schedule
            ->command("crm:send-installment-reminders --days={$days}")
            ->dailyAt($time)
            ->withoutOverlapping();
    })
    ->withExceptions(function (Exceptions $exceptions): void {
        $exceptions->render(function (AuthenticationException $exception, Request $request) {
            if ($request->is('api/*') || $request->expectsJson()) {
                return response()->json([
                    'message' => 'Unauthenticated.',
                ], 401);
            }

            return null;
        });
    })->create();
