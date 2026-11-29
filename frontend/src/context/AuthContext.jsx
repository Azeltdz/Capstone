// src/context/AuthContext.jsx
import { createContext, useContext, useState, useCallback } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { apiFetch } from "../api/client";
import ForcePasswordChange from "../components/ForcePasswordChange";

const AuthContext = createContext(null);

function readStoredUser() {
  try {
    const user = JSON.parse(sessionStorage.getItem("user"));
    return user && sessionStorage.getItem("token") ? user : null;
  } catch {
    return null;
  }
}

export function AuthProvider({ children }) {
  const queryClient = useQueryClient();
  const [user, setUser] = useState(readStoredUser);

  const login = useCallback(async (user_name, password, portal) => {
    const data = await apiFetch("/api/auth/login", {
      method: "POST",
      auth: false,
      body: JSON.stringify({ user_name, password, portal }),
    });
    sessionStorage.setItem("token", data.token);
    sessionStorage.setItem("user", JSON.stringify(data.user));
    setUser(data.user);
    return data.user;
  }, []);

  // Used after a password change: swaps in the fresh token and clears the "must change" flag.
  const applySession = useCallback((token, nextUser) => {
    sessionStorage.setItem("token", token);
    sessionStorage.setItem("user", JSON.stringify(nextUser));
    setUser(nextUser);
  }, []);

  const logout = useCallback(() => {
    sessionStorage.clear();
    queryClient.clear();
    setUser(null);
  }, [queryClient]);

  // The owner can always do everything. Other roles use the permission list the server sent at sign-in.
  const can = useCallback(
    (permission) => user?.role === "owner" || (user?.permissions ?? []).includes(permission),
    [user]
  );

  return (
    <AuthContext.Provider value={{ user, login, logout, applySession, can }}>
      {user?.must_change_password ? (
        <ForcePasswordChange user={user} onDone={applySession} onSignOut={logout} />
      ) : (
        children
      )}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used inside <AuthProvider>");
  return ctx;
}