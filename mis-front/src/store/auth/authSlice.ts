import { createAsyncThunk, createSlice, type PayloadAction } from "@reduxjs/toolkit";
import { api, clearPersistedAuthSession, isOfflineSessionToken } from "@/lib/api";
import { computeCredHash } from "@/lib/crypto";
import { buildDeviceName } from "@/lib/device";
import { clearOfflineAccounts, saveOfflineAccount } from "@/store/auth/offlineAccounts";
import {
  clearLastEnforcedOfflineDeadline,
  isOfflineAccessExpired,
  offlinePolicyGet,
  setLastEnforcedOfflineDeadline,
  setOfflineSystemBlocked,
  syncPendingOfflinePolicyReset,
} from "@/modules/offline-policy/offline-policy.repo";

type User = {
  id: number;
  uuid?: string;
  full_name: string;
  email: string;
  phone?: string | null;
  customer_id?: number | null;
  customer_uuid?: string | null;
  customer_name?: string | null;
  permissions: string[];
  roles?: string[];
};

type AuthState = {
  token: string | null;
  user: User | null;
  hydrated: boolean;
  status: "idle" | "loading" | "failed";
  error: string | null;
};

type LoginRejectValue = {
  message: string;
  allowOfflineFallback: boolean;
};

const initialState: AuthState = {
  token: null,
  user: null,
  hydrated: false,
  status: "idle",
  error: null,
};

function extractApiMessage(error: unknown, fallback: string): string {
  if (typeof error === "object" && error !== null) {
    const maybeResponse = (error as { response?: { data?: { message?: string } } }).response;
    const maybeMessage = maybeResponse?.data?.message;
    if (typeof maybeMessage === "string" && maybeMessage.trim()) {
      return maybeMessage;
    }
  }

  return fallback;
}

function resetAuthState(state: AuthState): void {
  state.token = null;
  state.user = null;
  state.hydrated = true;
  state.status = "idle";
  state.error = null;
}

export const login = createAsyncThunk<
  { token: string; user: User },
  { email: string; password: string },
  { rejectValue: LoginRejectValue }
>("auth/login", async ({ email, password }, thunkAPI) => {
  try {
    const res = await api.post("/api/auth/login", {
      email,
      password,
      device_name: buildDeviceName(),
    });
    const { token, user } = res.data as { token: string; user: User };

    localStorage.setItem("token", token);
    localStorage.setItem("user", JSON.stringify(user));

    try {
      localStorage.setItem("offline_user", JSON.stringify(user));
    } catch (error) {
      console.warn("authSlice: failed to store offline_user", error);
    }

    try {
      const hash = await computeCredHash(email, password);
      localStorage.setItem("cred_hash", hash);
      localStorage.setItem("offline_token", token);
      saveOfflineAccount(email, hash, token, user);
    } catch (error) {
      console.warn("computeCredHash failed", error);
    }

    // A successful online login should allow the online session to continue.
    setOfflineSystemBlocked(false);

    try {
      await syncPendingOfflinePolicyReset();
      const policy = await offlinePolicyGet();
      if (isOfflineAccessExpired(policy)) {
        setLastEnforcedOfflineDeadline(policy.system_offline_until);
      } else {
        clearLastEnforcedOfflineDeadline();
      }
    } catch {
      // Keep the existing cached policy/marker state on refresh failure.
    }

    return { token, user };
  } catch (error: unknown) {
    const statusCode =
      typeof error === "object" && error !== null
        ? (error as { response?: { status?: number } }).response?.status ?? null
        : null;

    const allowOfflineFallback =
      statusCode === null || (typeof statusCode === "number" && statusCode >= 500);

    return thunkAPI.rejectWithValue({
      message: extractApiMessage(error, "Login failed"),
      allowOfflineFallback,
    });
  }
});

export const fetchMe = createAsyncThunk<User, void, { rejectValue: string }>("auth/me", async (_, thunkAPI) => {
  try {
    const res = await api.get("/api/auth/me");
    const user = res.data.user as User;

    localStorage.setItem("user", JSON.stringify(user));
    return user;
  } catch {
    return thunkAPI.rejectWithValue("Unauthorized");
  }
});

export const logout = createAsyncThunk<void, void, { state: { auth: AuthState } }>(
  "auth/logout",
  async (_, thunkAPI) => {
    const token = thunkAPI.getState().auth.token;

    try {
      if (typeof navigator !== "undefined" && navigator.onLine && token && !isOfflineSessionToken(token)) {
        await api.post("/api/auth/logout");
      }
    } catch (error) {
      console.warn("logout: failed to revoke current Sanctum token", error);
    } finally {
      clearPersistedAuthSession();
    }
  }
);

const authSlice = createSlice({
  name: "auth",
  initialState,
  reducers: {
    hydrateAuth(state, action: PayloadAction<{ token: string | null; user: User | null }>) {
      state.token = action.payload.token;
      state.user = action.payload.user;
      state.hydrated = true;
    },
    logoutLocal(state) {
      resetAuthState(state);
      clearPersistedAuthSession();
    },
    clearOfflineCredentials() {
      localStorage.removeItem("cred_hash");
      localStorage.removeItem("offline_token");
      localStorage.removeItem("offline_user");
      clearOfflineAccounts();
    },
  },
  extraReducers(builder) {
    builder
      .addCase(login.pending, (state) => {
        state.status = "loading";
        state.error = null;
      })
      .addCase(login.fulfilled, (state, action) => {
        state.status = "idle";
        state.token = action.payload.token;
        state.user = action.payload.user;
        state.hydrated = true;
      })
      .addCase(login.rejected, (state, action) => {
        state.status = "failed";
        state.hydrated = true;
        state.error = action.payload?.message ?? action.error.message ?? "Login failed";
      })
      .addCase(fetchMe.fulfilled, (state, action) => {
        state.hydrated = true;
        state.user = action.payload;
      })
      .addCase(fetchMe.rejected, (state) => {
        state.hydrated = true;
      })
      .addCase(logout.fulfilled, (state) => {
        resetAuthState(state);
      });
  },
});

export const { hydrateAuth, logoutLocal, clearOfflineCredentials } = authSlice.actions;
export default authSlice.reducer;
