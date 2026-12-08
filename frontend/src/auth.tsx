import { createContext, ReactNode, useContext, useEffect, useState } from "react";
import { api, setUnauthorizedHandler, store, User } from "./api";

type Outlet = { outlet_id: number; code: string; name: string; is_active: boolean };

type AuthState = {
  user: User | null;
  outlets: Outlet[];
  outletId: number | null;
  setOutletId: (id: number | null) => void;
  login: (username: string, password: string) => Promise<void>;
  logout: () => void;
  ready: boolean;
};

const Ctx = createContext<AuthState>(null as any);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [outlets, setOutlets] = useState<Outlet[]>([]);
  const [outletId, setOutletIdState] = useState<number | null>(() => Number(store.get("outlet_id")) || null);
  const [ready, setReady] = useState(false);

  const logout = () => {
    store.set("token", null);
    store.set("outlet_id", null);
    setUser(null);
    setOutletIdState(null);
  };

  useEffect(() => {
    setUnauthorizedHandler(logout);
    if (!store.get("token")) {
      setReady(true);
      return;
    }
    api
      .get<User>("/auth/me")
      .then(setUser)
      .catch(logout)
      .finally(() => setReady(true));
  }, []);

  useEffect(() => {
    if (!user) return;
    api.get<Outlet[]>("/outlets").then((os) => {
      setOutlets(os);
      if (user.role !== "ADMIN") {
        // Staff are pinned to their outlet; the server ignores the header for them anyway.
        setOutletIdState(user.outlet_id);
        store.set("outlet_id", null);
      } else if (!outletId) {
        const first = os.find((o) => o.is_active);
        if (first) setOutletId(first.outlet_id);
      }
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user]);

  const setOutletId = (id: number | null) => {
    store.set("outlet_id", id ? String(id) : null);
    setOutletIdState(id);
  };

  const login = async (username: string, password: string) => {
    const r = await api.post<{ token: string; user: User }>("/auth/login", { username, password });
    store.set("token", r.token);
    setUser(r.user);
  };

  return (
    <Ctx.Provider value={{ user, outlets, outletId, setOutletId, login, logout, ready }}>{children}</Ctx.Provider>
  );
}

export const useAuth = () => useContext(Ctx);

export const can = {
  sell: (u: User | null) => !!u && ["CASHIER", "MANAGER", "ADMIN"].includes(u.role),
  stock: (u: User | null) => !!u && ["CLERK", "MANAGER", "ADMIN"].includes(u.role),
  manage: (u: User | null) => !!u && ["MANAGER", "ADMIN"].includes(u.role),
  admin: (u: User | null) => u?.role === "ADMIN",
};
