"use client";
import { Suspense, useState, type FormEvent } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useDispatch, useSelector } from "react-redux";
import type { AppDispatch, RootState } from "@/store/store";
import { login, hydrateAuth } from "@/store/auth/authSlice";
import { computeCredHash } from "@/lib/crypto";
import { findOfflineAccount } from "@/store/auth/offlineAccounts";
import { isOfflineAccessExpired, isOfflineSystemBlocked } from "@/modules/offline-policy/offline-policy.repo";
import { runSyncOnce } from "@/sync/syncEngine";
import { ArrowRight, Building2, Eye, EyeOff, FolderKanban, Globe2, Landmark, LoaderCircle, LockKeyhole, Mail, Moon, Sun } from "lucide-react";
import { useTheme } from "../../context/ThemeContext";
import { useLanguage } from "../../context/LanguageContext";
import styles from "./login.module.css";

const loginErrorKeys: Record<string, string> = {
  "Invalid credentials.": "invalidCredentials",
  "Login failed": "loginFailed",
  "Offline login failed": "offlineFailed",
  "No offline credentials stored": "offlineCredentialsMissing",
  "Offline access expired. Internet connection is required.": "offlineExpired",
};

function normalizeRedirectPath(raw: string | null): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed.startsWith("/")) return null;
  if (trimmed.startsWith("//")) return null;
  const pathOnly = trimmed.split(/[?#]/, 1)[0] || "/";
  if (pathOnly === "/offline" || pathOnly === "/login") return null;
  return trimmed;
}

async function hasCachedRoute(path: string): Promise<boolean> {
  if (typeof window === "undefined") return false;

  const normalized = path.trim();
  if (!normalized) return false;

  const basePath = normalized.split(/[?#]/, 1)[0] || "/";
  const candidates = new Set<string>([normalized, basePath]);

  try {
    candidates.add(new URL(basePath, window.location.origin).href);
  } catch {
    // Ignore malformed paths and fall back to the raw candidates.
  }

  if (basePath !== "/" && !basePath.endsWith("/")) {
    const trailingSlash = `${basePath}/`;
    candidates.add(trailingSlash);
    try {
      candidates.add(new URL(trailingSlash, window.location.origin).href);
    } catch {
      // Ignore malformed paths and fall back to the raw candidates.
    }
  }

  for (const candidate of candidates) {
    try {
      const match = await caches.match(candidate, { ignoreSearch: true });
      if (match) return true;
    } catch {
      // Ignore cache lookup errors and keep trying the other candidates.
    }
  }

  return false;
}

function LoginPageContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const dispatch = useDispatch<AppDispatch>();
  const { status, error } = useSelector((s: RootState) => s.auth);
  const { toggleTheme } = useTheme();
  const { isDari, setLanguage, t, tr } = useLanguage();
  const text = (key: string) => t(`authLogin.${key}`);
  const errorMessage = error ? (loginErrorKeys[error] ? text(loginErrorKeys[error]) : tr(error)) : null;
  const redirectTarget = normalizeRedirectPath(searchParams.get("redirect"));

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);

  const rejectLogin = (message: string) => {
    dispatch({ type: "auth/login/rejected", payload: { message, allowOfflineFallback: false } });
  };

  const saveSession = (token: string, user: unknown) => {
    try {
      localStorage.setItem("token", token);
      localStorage.setItem("user", JSON.stringify(user));
    } catch {}
    dispatch(hydrateAuth({ token, user: user as RootState["auth"]["user"] }));
  };

  const resolveDefaultRoute = (user: RootState["auth"]["user"] | null): string => {
    if (redirectTarget) return redirectTarget;
    if (Number(user?.customer_id ?? 0) > 0) return "/customer-portal";
    return "/";
  };

  const redirectAfterLogin = async (user: RootState["auth"]["user"] | null) => {
    const target = resolveDefaultRoute(user);
    if (navigator.onLine) {
      router.replace(target);
      return;
    }

    try {
      const offlineLanding = Number(user?.customer_id ?? 0) > 0 ? "/customer-portal" : "/";
      const navigateOffline = (path: string) => {
        window.location.replace(path);
      };

      if (await hasCachedRoute(target)) {
        navigateOffline(target);
        return;
      }

      if (await hasCachedRoute(offlineLanding)) {
        navigateOffline(offlineLanding);
        return;
      }

      navigateOffline(offlineLanding);
    } catch {
      window.location.replace(Number(user?.customer_id ?? 0) > 0 ? "/customer-portal" : "/");
    }
  };

  const tryOfflineLogin = async (): Promise<boolean> => {
    if (isOfflineSystemBlocked() || isOfflineAccessExpired()) {
      rejectLogin("Offline access expired. Internet connection is required.");
      return false;
    }

    const offlineAccount = findOfflineAccount(email);
    const storedHash = offlineAccount?.cred_hash ?? localStorage.getItem("cred_hash");
    if (!storedHash) {
      rejectLogin("No offline credentials stored");
      return false;
    }

    try {
      const currentHash = await computeCredHash(email, password);
      if (currentHash !== storedHash) {
        rejectLogin("Offline login failed");
        return false;
      }

      const storedToken = offlineAccount?.token ?? localStorage.getItem("token") ?? localStorage.getItem("offline_token");
      const storedUserRaw = offlineAccount ? JSON.stringify(offlineAccount.user) : localStorage.getItem("user") ?? localStorage.getItem("offline_user");

      if (!storedToken && !storedUserRaw) {
        rejectLogin("Offline login failed");
        return false;
      }

      const tokenToUse = storedToken || "offline-token";
      let userToUse: unknown = { id: null, full_name: null, email, roles: [], permissions: [] };

      if (storedUserRaw) {
        try {
          userToUse = JSON.parse(storedUserRaw) as unknown;
        } catch {
          userToUse = { id: null, full_name: null, email, roles: [], permissions: [] };
        }
      }

      saveSession(tokenToUse, userToUse);
      await redirectAfterLogin(userToUse as RootState["auth"]["user"]);
      return true;
    } catch {
      rejectLogin("Offline login failed");
      return false;
    }
  };

  const tryOnlineLogin = async (): Promise<{ ok: boolean; allowOfflineFallback: boolean }> => {
    try {
      const result = await dispatch(login({ email, password }));
      if (!login.fulfilled.match(result)) {
        return {
          ok: false,
          allowOfflineFallback: Boolean(login.rejected.match(result) && result.payload?.allowOfflineFallback),
        };
      }
      void runSyncOnce().catch((error) => {
        console.warn("Initial sync after login failed", error);
      });
      router.replace(resolveDefaultRoute(result.payload.user));
      return { ok: true, allowOfflineFallback: false };
    } catch {
      return { ok: false, allowOfflineFallback: true };
    }
  };

  const handleSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();

    if (!navigator.onLine) {
      await tryOfflineLogin();
      return;
    }

    const onlineResult = await tryOnlineLogin();
    if (!onlineResult.ok && onlineResult.allowOfflineFallback) {
      await tryOfflineLogin();
    }
  };

  return (
    <main className={styles.page} data-testid="login-page" data-no-auto-translate="true">
      <header className={styles.header}>
        <div className={styles.brand}>
          <span className={styles.brandMark}><Building2 size={22} aria-hidden="true" /></span>
          <div><p className={styles.brandName} dir="ltr">MIS SYSTEM</p><p className={styles.brandNote}>{text("brandNote")}</p></div>
        </div>
        <div className={styles.controls}>
          <button type="button" className={styles.languageButton} onClick={() => setLanguage(isDari ? "en" : "dari")} aria-label={text(isDari ? "switchEnglish" : "switchDari")}>
            <Globe2 size={16} aria-hidden="true" /><span>{isDari ? "English" : "دری"}</span>
          </button>
          <button type="button" className={styles.iconButton} onClick={toggleTheme} aria-label={text("toggleTheme")} title={text("toggleTheme")}>
            <Sun size={18} className={styles.themeSun} aria-hidden="true" /><Moon size={18} className={styles.themeMoon} aria-hidden="true" />
          </button>
        </div>
      </header>

      <div className={styles.workspace}>
        <aside className={styles.showcase} aria-labelledby="login-introduction">
          <p className={styles.eyebrow}>{text("eyebrow")}</p>
          <h2 id="login-introduction">{text("headline")}<br /><span>{text("headlineAccent")}</span></h2>
          <p className={styles.introduction}>{text("introduction")}</p>
          <div className={styles.blueprint} aria-hidden="true">
            <svg viewBox="0 0 420 220" fill="none">
              <path d="M38 28H382M38 20V36M382 20V36M24 42V194M16 42H32M16 194H32" className={styles.dimensions} />
              <path d="M50 46H368V188H50V46ZM50 130H154M154 46V96M154 120V188M154 146H240M240 46V146M264 146H368M296 46V146" strokeWidth="3" />
              <path d="M154 96A24 24 0 0 1 178 120H154M240 146A24 24 0 0 1 264 122V146" className={styles.dimensions} />
              <path d="M68 62H130V106H68V62ZM78 62V106M120 62V106M180 62H214V98H180V62ZM310 62H352V112H310V62ZM318 70H344V104H318V70ZM72 146H126V170H72V146ZM182 160H226V176H182V160ZM290 166H350M290 174H350M290 182H350" strokeWidth="1.5" />
              <path d="M88 46H118M180 46H214M322 46H350M50 80V106M368 84V116M88 188H120M186 188H216" className={styles.windows} strokeWidth="5" />
              <circle cx="202" cy="117" r="5" className={styles.planMarker} />
            </svg>
            <span className={styles.planCaption}><span />{text("planCaption")}</span>
          </div>
          <div className={styles.features}>
            <span><Building2 size={16} aria-hidden="true" />{text("properties")}</span>
            <span><Landmark size={16} aria-hidden="true" />{text("finance")}</span>
            <span><FolderKanban size={16} aria-hidden="true" />{text("projects")}</span>
          </div>
        </aside>

        <section className={styles.formPanel} aria-labelledby="login-title">
          <div className={styles.formHeading}>
            <span className={styles.formMark}><LockKeyhole size={21} aria-hidden="true" /></span>
            <p className={styles.eyebrow}>{text("workspace")}</p>
            <h1 id="login-title">{text("welcome")}</h1>
            <p>{text("signInHint")}</p>
          </div>
          <form className={styles.form} onSubmit={handleSubmit} aria-busy={status === "loading"}>
            <div className={styles.field}>
              <label htmlFor="login-email">{text("email")}</label>
              <div className={styles.inputWrap}>
                <Mail size={17} aria-hidden="true" />
                <input
                  id="login-email"
                  name="email"
                  type="email"
                  autoComplete="username"
                  autoCapitalize="none"
                  spellCheck={false}
                  dir="ltr"
                  required
                  placeholder="you@company.com"
                  aria-describedby={error ? "login-error" : undefined}
                  disabled={status === "loading"}
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                />
              </div>
            </div>

            <div className={styles.field}>
              <label htmlFor="login-password">{text("password")}</label>
              <div className={styles.inputWrap}>
                <LockKeyhole size={17} aria-hidden="true" />
                <input
                  id="login-password"
                  name="password"
                  type={showPassword ? 'text' : 'password'}
                  autoComplete="current-password"
                  dir="ltr"
                  required
                  placeholder={text("passwordPlaceholder")}
                  aria-describedby={error ? "login-error" : undefined}
                  disabled={status === "loading"}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((current) => !current)}
                  className={styles.passwordToggle}
                  aria-label={text(showPassword ? "hidePassword" : "showPassword")}
                  aria-pressed={showPassword}
                >
                  {showPassword ? <EyeOff size={17} aria-hidden="true" /> : <Eye size={17} aria-hidden="true" />}
                </button>
              </div>
            </div>
            {errorMessage && <div id="login-error" className={styles.error} role="alert">{errorMessage}</div>}
            <button
              type="submit"
              className={styles.submit}
              disabled={status === "loading"}
            >
              {status === "loading" ? <LoaderCircle size={18} className={styles.spinner} aria-hidden="true" /> : null}
              {text(status === "loading" ? "signingIn" : "signIn")}
              {status !== "loading" ? <ArrowRight size={17} className={styles.submitArrow} aria-hidden="true" /> : null}
            </button>
          </form>
          <div className={styles.offlineNote}><LockKeyhole size={16} aria-hidden="true" /><p>{text("offlineNote")}</p></div>
        </section>
      </div>
      <footer className={styles.footer}>{text("footer")}</footer>
    </main>
  );
}

export default function LoginPage() {
  return (
    <Suspense
      fallback={<LoginLoading />}
    >
      <LoginPageContent />
    </Suspense>
  );
}

function LoginLoading() {
  const { t } = useLanguage();
  return <main className={styles.loading} role="status"><LoaderCircle size={20} className={styles.spinner} aria-hidden="true" />{t("authLogin.loading")}</main>;
}
