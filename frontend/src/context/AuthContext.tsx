"use client";

import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { User, UserRole } from "@/types";
import { api, tokenStorage, ApiTokenResponse, AUTH_SESSION_KEY, TOKEN_KEY } from "@/lib/api";

interface AuthResult {
  success: boolean;
  role?: UserRole;
  error?: string;
  user?: User;
}

interface AuthContextType {
  user: User | null;
  role: UserRole | null;
  isAuthenticated: boolean;
  isLoading: boolean;
  loginWithCredentials: (identifier: string, password: string) => Promise<AuthResult>;
  logout: () => void;
  switchRole: (role: UserRole) => void;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

const STORAGE_KEY = AUTH_SESSION_KEY;

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [isLoading, setIsLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;

    async function restoreSession() {
      const storedToken = tokenStorage.get();
      const storedUser = localStorage.getItem(STORAGE_KEY);

      if (storedToken) {
        let parsed: Partial<User> = {};
        if (storedUser) {
          try {
            parsed = JSON.parse(storedUser) as Partial<User>;
          } catch {
            parsed = {};
          }
        }

        try {
          const me = await api.auth.getMe();
          if (cancelled) return;

          if (me.role === "STUDENT") {
            tokenStorage.clear();
            localStorage.removeItem(STORAGE_KEY);
            setUser(null);
            setIsLoading(false);
            return;
          }

          const department = me.department ?? parsed.metadata?.department;

          const verifiedUser: User = {
            id: String(me.id),
            name: me.full_name,
            email: me.email,
            role: me.role,
            metadata: {
              ...parsed.metadata,
              employeeId:
                me.role === "INVIGILATOR"
                  ? parsed.metadata?.employeeId || me.username
                  : parsed.metadata?.employeeId,
              designation:
                me.role === "ROOT"
                  ? parsed.metadata?.designation || "Controller of Examinations"
                  : parsed.metadata?.designation,
              department: department || undefined,
            },
          };

          localStorage.setItem(STORAGE_KEY, JSON.stringify(verifiedUser));
          setUser(verifiedUser);
          setIsLoading(false);
        } catch (err: unknown) {
          if (cancelled) return;
          const status =
            err && typeof err === "object" && "status" in err
              ? Number((err as { status?: number }).status)
              : undefined;
          if (status === 401 || status === 403) {
            console.warn("Session token invalid or expired, clearing auth.");
            tokenStorage.clear();
            localStorage.removeItem(STORAGE_KEY);
            setUser(null);
          } else {
            // Preserve stored session on transient network/5xx errors
            console.warn("Session verification temporarily unavailable; keeping cached session.");
            if (parsed && parsed.id && parsed.role && parsed.role !== "STUDENT") {
              setUser(parsed as User);
            }
          }
          setIsLoading(false);
        }
      } else {
        localStorage.removeItem(STORAGE_KEY);
        setUser(null);
        setIsLoading(false);
      }
    }

    restoreSession();

    const handleStorageChange = (e: StorageEvent) => {
      if ((e.key === TOKEN_KEY || e.key === STORAGE_KEY) && !e.newValue) {
        tokenStorage.clear();
        localStorage.removeItem(STORAGE_KEY);
        setUser(null);
      }
    };
    window.addEventListener("storage", handleStorageChange);

    return () => {
      cancelled = true;
      window.removeEventListener("storage", handleStorageChange);
    };
  }, []);

  const loginWithCredentials = useCallback(async (
    identifier: string,
    password: string
  ): Promise<AuthResult> => {
    setIsLoading(true);

    try {
      const res: ApiTokenResponse = await api.auth.login(identifier.trim(), password);

      if (res.role === "STUDENT") {
        tokenStorage.clear();
        localStorage.removeItem(STORAGE_KEY);
        setIsLoading(false);
        return {
          success: false,
          error: "Student portal login is disabled.",
        };
      }

      tokenStorage.set(res.access_token);

      const department = res.department ?? undefined;

      const authenticatedUser: User = {
        id: String(res.user_id),
        name: res.full_name,
        email: res.email,
        role: res.role,
        metadata: {
          employeeId: res.role === "INVIGILATOR" ? res.identifier : undefined,
          designation: res.role === "ROOT" ? "Controller of Examinations" : undefined,
          department,
        },
      };

      setUser(authenticatedUser);
      localStorage.setItem(STORAGE_KEY, JSON.stringify(authenticatedUser));
      setIsLoading(false);

      return {
        success: true,
        role: res.role,
        user: authenticatedUser,
      };
    } catch (err: unknown) {
      setIsLoading(false);
      const errMsg = err instanceof Error ? err.message : "Authentication failed.";
      return {
        success: false,
        error: errMsg,
      };
    }
  }, []);

  const logout = useCallback(() => {
    const activeToken = tokenStorage.get();
    tokenStorage.clear();
    if (typeof window !== "undefined") {
      localStorage.removeItem(STORAGE_KEY);
      sessionStorage.removeItem("gkce_notif_prompt_dismissed");
    }
    setUser(null);
    if (activeToken) {
      void api.auth.logout(activeToken);
    }
  }, []);

  const switchRole = useCallback((_newRole?: UserRole) => {
    // In authentic authentication, role switching requires logging in as an account with that role
    void _newRole;
    logout();
    if (typeof window !== "undefined") {
      window.location.replace("/login");
    }
  }, [logout]);

  const contextValue = useMemo<AuthContextType>(
    () => ({
      user,
      role: user?.role || null,
      isAuthenticated: !!user,
      isLoading,
      loginWithCredentials,
      logout,
      switchRole,
    }),
    [user, isLoading, loginWithCredentials, logout, switchRole]
  );

  return (
    <AuthContext.Provider value={contextValue}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error("useAuth must be used within an AuthProvider");
  }
  return context;
}
