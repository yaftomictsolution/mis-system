<?php

namespace App\Services;

use App\Models\User;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\Artisan;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\File;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Facades\Storage;
use Illuminate\Support\Str;
use RuntimeException;
use Spatie\Permission\PermissionRegistrar;
use Throwable;

class SystemDataResetService
{
    public const CONFIRMATION_TEXT = 'FULL RESET';

    private const COUNTDOWN_SECONDS = 10;

    private const RUN_TTL_SECONDS = 600;

    private const LOCK_TTL_SECONDS = 1800;

    private const PRESERVED_TABLES = [
        'migrations',
        'users',
        'roles',
        'permissions',
        'model_has_roles',
        'model_has_permissions',
        'role_has_permissions',
    ];

    private const FINAL_TABLES = [
        'cache',
        'cache_locks',
        'jobs',
        'job_batches',
        'failed_jobs',
        'sessions',
        'personal_access_tokens',
    ];

    public function preview(): array
    {
        $tables = $this->clearableTables();
        $counts = [];
        $totalRecords = 0;

        foreach ($tables as $table) {
            $count = (int) DB::table($table)->count();
            $counts[$table] = $count;
            $totalRecords += $count;
        }

        $publicFiles = Storage::disk('public')->allFiles();
        $privateFiles = collect(Storage::disk('local')->allFiles())
            ->reject(fn (string $path): bool => $this->isResetInfrastructurePath($path))
            ->values();

        return [
            'confirmation_text' => self::CONFIRMATION_TEXT,
            'countdown_seconds' => self::COUNTDOWN_SECONDS,
            'preserved_tables' => self::PRESERVED_TABLES,
            'tables_to_clear' => $tables->count(),
            'records_to_clear' => $totalRecords,
            'files_to_clear' => count($publicFiles) + $privateFiles->count(),
            'non_empty_tables' => collect($counts)
                ->filter(fn (int $count): bool => $count > 0)
                ->all(),
            'backup_created' => false,
        ];
    }

    public function prepare(int $actorId): array
    {
        $this->ensureInfrastructureDirectory();
        $this->cleanupExpiredRuns();

        if ($this->isWriteLocked()) {
            throw new RuntimeException('A system data reset is already running.');
        }

        $runId = (string) Str::uuid();
        $statusToken = Str::random(80);
        $preparedAt = now();
        $notBefore = $preparedAt->copy()->addSeconds(self::COUNTDOWN_SECONDS);

        $run = [
            'run_id' => $runId,
            'status_token_hash' => hash('sha256', $statusToken),
            'actor_id' => $actorId,
            'status' => 'prepared',
            'phase' => 'confirmation',
            'progress' => 0,
            'message' => 'Confirmation accepted. Waiting for the safety countdown.',
            'current_item' => null,
            'completed_items' => 0,
            'total_items' => 0,
            'prepared_at' => $preparedAt->toISOString(),
            'not_before' => $notBefore->toISOString(),
            'expires_at' => $preparedAt->copy()->addSeconds(self::RUN_TTL_SECONDS)->toISOString(),
            'started_at' => null,
            'completed_at' => null,
            'epoch' => null,
            'error' => null,
        ];

        $this->writeRun($runId, $run);

        return [
            'run_id' => $runId,
            'status_token' => $statusToken,
            'not_before' => $run['not_before'],
            'expires_at' => $run['expires_at'],
            'countdown_seconds' => self::COUNTDOWN_SECONDS,
        ];
    }

    public function execute(string $runId, string $statusToken, int $actorId): array
    {
        $run = $this->authorizedRun($runId, $statusToken);

        if ((int) ($run['actor_id'] ?? 0) !== $actorId) {
            throw new RuntimeException('Only the administrator who prepared this reset can execute it.');
        }
        if (($run['status'] ?? null) !== 'prepared') {
            throw new RuntimeException('This reset request is no longer available for execution.');
        }
        if (now()->lt((string) ($run['not_before'] ?? ''))) {
            throw new RuntimeException('The safety countdown has not finished yet.');
        }
        if (now()->gte((string) ($run['expires_at'] ?? ''))) {
            throw new RuntimeException('This reset request has expired. Start again.');
        }

        $this->acquireWriteLock($runId);
        $databaseLockAcquired = false;

        try {
            @set_time_limit(0);
            $databaseLockAcquired = $this->acquireDatabaseLock();
            if (! $databaseLockAcquired) {
                throw new RuntimeException('The database reset lock could not be acquired.');
            }

            $this->updateRun($runId, [
                'status' => 'running',
                'phase' => 'preflight',
                'progress' => 3,
                'message' => 'Locking writes and validating the database.',
                'started_at' => now()->toISOString(),
            ]);

            $tables = $this->clearableTables();
            $this->detachPreservedReferences($tables);
            $this->sanitizePreservedAuthorizationData($tables);

            $publicFiles = collect(Storage::disk('public')->allFiles());
            $privateFiles = collect(Storage::disk('local')->allFiles())
                ->reject(fn (string $path): bool => $this->isResetInfrastructurePath($path))
                ->values();
            $totalItems = $tables->count() + $publicFiles->count() + $privateFiles->count();
            $completedItems = 0;

            $this->updateRun($runId, [
                'phase' => 'database',
                'progress' => 8,
                'message' => 'Removing all non-authorization database records.',
                'total_items' => $totalItems,
            ]);

            $this->disableForeignKeys();
            try {
                foreach ($tables as $table) {
                    $this->clearTable($table);
                    $completedItems++;
                    $this->updateItemProgress(
                        $runId,
                        'database',
                        'Clearing database tables.',
                        $table,
                        $completedItems,
                        $totalItems,
                        8,
                        76
                    );
                }
            } finally {
                $this->enableForeignKeys();
            }

            foreach ($publicFiles as $path) {
                Storage::disk('public')->delete($path);
                $completedItems++;
                $this->updateItemProgress(
                    $runId,
                    'uploads',
                    'Deleting uploaded business files.',
                    $path,
                    $completedItems,
                    $totalItems,
                    76,
                    88
                );
            }

            foreach ($privateFiles as $path) {
                Storage::disk('local')->delete($path);
                $completedItems++;
                $this->updateItemProgress(
                    $runId,
                    'uploads',
                    'Deleting private application files.',
                    $path,
                    $completedItems,
                    $totalItems,
                    76,
                    88
                );
            }

            $this->updateRun($runId, [
                'phase' => 'server_cache',
                'progress' => 90,
                'message' => 'Clearing server caches and application logs.',
                'current_item' => null,
            ]);
            $this->clearServerCaches();
            $this->clearApplicationLogs();

            $this->updateRun($runId, [
                'phase' => 'verification',
                'progress' => 96,
                'message' => 'Verifying that every target table is empty.',
            ]);
            $this->verifyClearedTables($tables);

            $state = $this->rotateEpoch();
            app(PermissionRegistrar::class)->forgetCachedPermissions();

            $this->updateRun($runId, [
                'status' => 'completed',
                'phase' => 'completed',
                'progress' => 100,
                'message' => 'Full system reset completed. Clearing this browser now.',
                'current_item' => null,
                'completed_items' => $totalItems,
                'total_items' => $totalItems,
                'completed_at' => now()->toISOString(),
                'epoch' => $state['epoch'],
                'error' => null,
            ]);

            return $this->publicRun($this->readRun($runId));
        } catch (Throwable $exception) {
            $this->updateRun($runId, [
                'status' => 'failed',
                'phase' => 'failed',
                'message' => 'The reset stopped because an error occurred.',
                'error' => $exception->getMessage(),
                'completed_at' => now()->toISOString(),
            ]);

            throw $exception;
        } finally {
            if ($databaseLockAcquired) {
                $this->releaseDatabaseLock();
            }
            $this->releaseWriteLock($runId);
        }
    }

    public function status(string $runId, string $statusToken): array
    {
        return $this->publicRun($this->authorizedRun($runId, $statusToken));
    }

    public function state(): array
    {
        $this->ensureInfrastructureDirectory();
        $path = $this->epochPath();

        if (! File::exists($path)) {
            $this->writeJson($path, [
                'epoch' => (string) Str::uuid(),
                'reset_at' => null,
            ]);
        }

        $state = $this->readJson($path);

        return [
            'epoch' => (string) ($state['epoch'] ?? ''),
            'reset_at' => $state['reset_at'] ?? null,
            'reset_active' => $this->isWriteLocked(),
        ];
    }

    public function isWriteLocked(): bool
    {
        $path = $this->activeLockPath();
        if (! File::exists($path)) {
            return false;
        }

        $lock = $this->readJson($path);
        $startedAt = strtotime((string) ($lock['started_at'] ?? '')) ?: 0;
        if ($startedAt > 0 && (time() - $startedAt) > self::LOCK_TTL_SECONDS) {
            File::delete($path);

            return false;
        }

        return true;
    }

    private function clearableTables(): Collection
    {
        $tables = $this->databaseTables();
        $missing = collect(self::PRESERVED_TABLES)->diff($tables);
        if ($missing->isNotEmpty()) {
            throw new RuntimeException('Required authorization tables are missing: '.$missing->join(', '));
        }

        $clearable = $tables->diff(self::PRESERVED_TABLES)->values();
        $normal = $clearable->diff(self::FINAL_TABLES)->sort()->values();
        $final = collect(self::FINAL_TABLES)->filter(fn (string $table): bool => $clearable->contains($table));

        return $normal->concat($final)->values();
    }

    private function databaseTables(): Collection
    {
        if (DB::getDriverName() === 'sqlite') {
            return collect(DB::select("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'"))
                ->map(fn (object $row): string => (string) $row->name)
                ->sort()
                ->values();
        }

        return collect(DB::select("SHOW FULL TABLES WHERE Table_type = 'BASE TABLE'"))
            ->map(function (object $row): string {
                $values = array_values((array) $row);

                return (string) ($values[0] ?? '');
            })
            ->filter()
            ->sort()
            ->values();
    }

    private function detachPreservedReferences(Collection $clearableTables): void
    {
        if (DB::getDriverName() === 'sqlite') {
            foreach (self::PRESERVED_TABLES as $table) {
                if (! in_array($table, $this->databaseTables()->all(), true)) {
                    continue;
                }
                $columns = collect(DB::select('PRAGMA table_info('.$this->quoteIdentifier($table).')'))
                    ->keyBy(fn (object $row): string => (string) $row->name);
                foreach (DB::select('PRAGMA foreign_key_list('.$this->quoteIdentifier($table).')') as $foreignKey) {
                    $parent = (string) $foreignKey->table;
                    if (! $clearableTables->contains($parent)) {
                        continue;
                    }
                    $column = (string) $foreignKey->from;
                    if ((int) ($columns->get($column)->notnull ?? 1) === 1) {
                        throw new RuntimeException("Preserved {$table}.{$column} requires cleared table {$parent}.");
                    }
                    DB::table($table)->update([$column => null]);
                }
            }

            return;
        }

        $database = (string) DB::connection()->getDatabaseName();
        $foreignKeys = DB::select(
            <<<'SQL'
SELECT kcu.TABLE_NAME AS child_table,
       kcu.COLUMN_NAME AS child_column,
       kcu.REFERENCED_TABLE_NAME AS parent_table,
       cols.IS_NULLABLE AS is_nullable
FROM information_schema.KEY_COLUMN_USAGE kcu
JOIN information_schema.COLUMNS cols
  ON cols.TABLE_SCHEMA = kcu.TABLE_SCHEMA
 AND cols.TABLE_NAME = kcu.TABLE_NAME
 AND cols.COLUMN_NAME = kcu.COLUMN_NAME
WHERE kcu.TABLE_SCHEMA = ?
  AND kcu.REFERENCED_TABLE_NAME IS NOT NULL
SQL,
            [$database]
        );

        foreach ($foreignKeys as $foreignKey) {
            $child = (string) $foreignKey->child_table;
            $parent = (string) $foreignKey->parent_table;
            if (! in_array($child, self::PRESERVED_TABLES, true) || ! $clearableTables->contains($parent)) {
                continue;
            }
            $column = (string) $foreignKey->child_column;
            if ((string) $foreignKey->is_nullable !== 'YES') {
                throw new RuntimeException("Preserved {$child}.{$column} requires cleared table {$parent}.");
            }
            DB::table($child)->update([$column => null]);
        }
    }

    private function sanitizePreservedAuthorizationData(Collection $clearableTables): void
    {
        if ($clearableTables->contains('customers') && Schema::hasColumn('users', 'customer_id')) {
            DB::table('users')->whereNotNull('customer_id')->update(['customer_id' => null]);
        }

        foreach (['model_has_roles', 'model_has_permissions'] as $pivotTable) {
            DB::table($pivotTable)
                ->where('model_type', '!=', User::class)
                ->delete();

            DB::table($pivotTable)
                ->whereNotIn('model_id', DB::table('users')->select('id'))
                ->delete();
        }
    }

    private function clearTable(string $table): void
    {
        if (DB::getDriverName() === 'sqlite') {
            DB::table($table)->delete();
            try {
                DB::table('sqlite_sequence')->where('name', $table)->delete();
            } catch (Throwable) {
                // sqlite_sequence does not exist until an AUTOINCREMENT table is created.
            }

            return;
        }

        DB::statement('TRUNCATE TABLE '.$this->quoteIdentifier($table));
    }

    private function disableForeignKeys(): void
    {
        DB::statement(DB::getDriverName() === 'sqlite' ? 'PRAGMA foreign_keys = OFF' : 'SET FOREIGN_KEY_CHECKS=0');
    }

    private function enableForeignKeys(): void
    {
        DB::statement(DB::getDriverName() === 'sqlite' ? 'PRAGMA foreign_keys = ON' : 'SET FOREIGN_KEY_CHECKS=1');
    }

    private function verifyClearedTables(Collection $tables): void
    {
        $remaining = [];
        foreach ($tables as $table) {
            $count = (int) DB::table($table)->count();
            if ($count !== 0) {
                $remaining[$table] = $count;
            }
        }

        if ($remaining !== []) {
            throw new RuntimeException('Reset verification failed: '.json_encode($remaining));
        }
    }

    private function updateItemProgress(
        string $runId,
        string $phase,
        string $message,
        string $currentItem,
        int $completedItems,
        int $totalItems,
        int $minimum,
        int $maximum
    ): void {
        $ratio = $totalItems > 0 ? $completedItems / $totalItems : 1;
        $progress = min($maximum, max($minimum, (int) floor($minimum + (($maximum - $minimum) * $ratio))));

        $this->updateRun($runId, [
            'phase' => $phase,
            'progress' => $progress,
            'message' => $message,
            'current_item' => $currentItem,
            'completed_items' => $completedItems,
            'total_items' => $totalItems,
        ]);
    }

    private function clearServerCaches(): void
    {
        foreach (['cache:clear', 'view:clear', 'route:clear', 'config:clear', 'event:clear'] as $command) {
            try {
                Artisan::call($command);
            } catch (Throwable) {
                // Database and browser reset verification remain authoritative.
            }
        }
    }

    private function clearApplicationLogs(): void
    {
        if (app()->environment('testing')) {
            return;
        }

        foreach (File::files(storage_path('logs')) as $file) {
            if ($file->getFilename() !== '.gitignore') {
                File::delete($file->getPathname());
            }
        }
    }

    private function rotateEpoch(): array
    {
        $state = [
            'epoch' => (string) Str::uuid(),
            'reset_at' => now()->toISOString(),
        ];
        $this->writeJson($this->epochPath(), $state);

        return $state;
    }

    private function acquireDatabaseLock(): bool
    {
        if (DB::getDriverName() === 'sqlite') {
            return true;
        }

        return (int) DB::scalar('SELECT GET_LOCK(?, 10)', ['mis_full_system_data_reset']) === 1;
    }

    private function releaseDatabaseLock(): void
    {
        if (DB::getDriverName() !== 'sqlite') {
            DB::select('SELECT RELEASE_LOCK(?)', ['mis_full_system_data_reset']);
        }
    }

    private function acquireWriteLock(string $runId): void
    {
        $this->ensureInfrastructureDirectory();
        $path = $this->activeLockPath();
        if ($this->isWriteLocked()) {
            throw new RuntimeException('A system data reset is already running.');
        }

        $handle = @fopen($path, 'x');
        if ($handle === false) {
            throw new RuntimeException('The system write lock could not be acquired.');
        }

        fwrite($handle, json_encode([
            'run_id' => $runId,
            'started_at' => now()->toISOString(),
        ], JSON_THROW_ON_ERROR));
        fclose($handle);
        @chmod($path, 0600);
    }

    private function releaseWriteLock(string $runId): void
    {
        $path = $this->activeLockPath();
        if (! File::exists($path)) {
            return;
        }

        $lock = $this->readJson($path);
        if (($lock['run_id'] ?? null) === $runId) {
            File::delete($path);
        }
    }

    private function authorizedRun(string $runId, string $statusToken): array
    {
        $run = $this->readRun($runId);
        $expected = (string) ($run['status_token_hash'] ?? '');
        if ($expected === '' || ! hash_equals($expected, hash('sha256', $statusToken))) {
            throw new RuntimeException('Reset status token is invalid.');
        }

        return $run;
    }

    private function publicRun(array $run): array
    {
        unset($run['status_token_hash'], $run['actor_id']);

        return $run;
    }

    private function updateRun(string $runId, array $changes): void
    {
        $this->writeRun($runId, array_merge($this->readRun($runId), $changes));
    }

    private function readRun(string $runId): array
    {
        $path = $this->runPath($runId);
        if (! File::exists($path)) {
            throw new RuntimeException('Reset request was not found.');
        }

        return $this->readJson($path);
    }

    private function writeRun(string $runId, array $run): void
    {
        $this->writeJson($this->runPath($runId), $run);
    }

    private function cleanupExpiredRuns(): void
    {
        foreach (File::glob($this->runsDirectory().'/*.json') ?: [] as $path) {
            if ((time() - (int) File::lastModified($path)) > 86400) {
                File::delete($path);
            }
        }
    }

    private function runPath(string $runId): string
    {
        if (! preg_match('/^[0-9a-f-]{36}$/i', $runId)) {
            throw new RuntimeException('Reset request identifier is invalid.');
        }

        return $this->runsDirectory().'/'.strtolower($runId).'.json';
    }

    private function isResetInfrastructurePath(string $path): bool
    {
        $normalized = ltrim(str_replace('\\', '/', $path), '/');

        return $normalized === '.gitignore' || Str::startsWith($normalized, 'system-reset/');
    }

    private function ensureInfrastructureDirectory(): void
    {
        File::ensureDirectoryExists($this->runsDirectory(), 0700, true);
    }

    private function infrastructureDirectory(): string
    {
        return storage_path('app/private/system-reset');
    }

    private function runsDirectory(): string
    {
        return $this->infrastructureDirectory().'/runs';
    }

    private function epochPath(): string
    {
        return $this->infrastructureDirectory().'/epoch.json';
    }

    private function activeLockPath(): string
    {
        return $this->infrastructureDirectory().'/active.lock';
    }

    private function readJson(string $path): array
    {
        $decoded = json_decode((string) File::get($path), true);
        if (! is_array($decoded)) {
            throw new RuntimeException('System reset state file is invalid.');
        }

        return $decoded;
    }

    private function writeJson(string $path, array $payload): void
    {
        File::ensureDirectoryExists(dirname($path), 0700, true);
        $temporary = $path.'.tmp-'.Str::random(12);
        File::put($temporary, json_encode($payload, JSON_PRETTY_PRINT | JSON_UNESCAPED_SLASHES | JSON_THROW_ON_ERROR), true);
        @chmod($temporary, 0600);
        if (! @rename($temporary, $path)) {
            File::delete($temporary);
            throw new RuntimeException('Unable to save system reset state.');
        }
        @chmod($path, 0600);
    }

    private function quoteIdentifier(string $identifier): string
    {
        $quote = DB::getDriverName() === 'mysql' ? '`' : '"';

        return $quote.str_replace($quote, $quote.$quote, $identifier).$quote;
    }
}
