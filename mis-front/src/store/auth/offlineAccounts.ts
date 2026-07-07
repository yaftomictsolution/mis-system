export type OfflineAccount = {
  email: string;
  cred_hash: string;
  token: string | null;
  user: unknown;
  updated_at: number;
};

const STORAGE_KEY = "offline_accounts_v1";
const MAX_ACCOUNTS = 20;

function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

function readRawAccounts(): OfflineAccount[] {
  if (typeof window === "undefined") return [];

  const raw = localStorage.getItem(STORAGE_KEY);
  if (!raw) return [];

  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map((item) => {
        if (!item || typeof item !== "object") return null;
        const row = item as Partial<OfflineAccount>;
        const email = typeof row.email === "string" ? normalizeEmail(row.email) : "";
        const credHash = typeof row.cred_hash === "string" ? row.cred_hash : "";
        if (!email || !credHash) return null;
        return {
          email,
          cred_hash: credHash,
          token: typeof row.token === "string" && row.token.trim() ? row.token : null,
          user: row.user ?? null,
          updated_at: Number.isFinite(Number(row.updated_at)) ? Number(row.updated_at) : 0,
        };
      })
      .filter(Boolean) as OfflineAccount[];
  } catch {
    return [];
  }
}

function writeAccounts(accounts: OfflineAccount[]): void {
  if (typeof window === "undefined") return;

  const normalized = accounts
    .filter((account) => account.email && account.cred_hash)
    .sort((left, right) => right.updated_at - left.updated_at)
    .slice(0, MAX_ACCOUNTS);

  localStorage.setItem(STORAGE_KEY, JSON.stringify(normalized));
}

export function listOfflineAccounts(): OfflineAccount[] {
  return readRawAccounts();
}

export function findOfflineAccount(email: string): OfflineAccount | null {
  const normalizedEmail = normalizeEmail(email);
  if (!normalizedEmail) return null;
  return readRawAccounts().find((account) => account.email === normalizedEmail) ?? null;
}

export function saveOfflineAccount(email: string, credHash: string, token: string | null, user: unknown): void {
  const normalizedEmail = normalizeEmail(email);
  const normalizedHash = credHash.trim();
  if (!normalizedEmail || !normalizedHash) return;

  const accounts = readRawAccounts().filter((account) => account.email !== normalizedEmail);
  accounts.push({
    email: normalizedEmail,
    cred_hash: normalizedHash,
    token: token?.trim() || null,
    user,
    updated_at: Date.now(),
  });
  writeAccounts(accounts);
}

export function clearOfflineAccounts(): void {
  if (typeof window === "undefined") return;
  localStorage.removeItem(STORAGE_KEY);
}
