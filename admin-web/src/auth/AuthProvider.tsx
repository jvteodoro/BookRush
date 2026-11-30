import Keycloak from "keycloak-js";
import { PropsWithChildren, useEffect, useMemo, useState } from "react";
import { config } from "../lib/config";
import { setAccessToken } from "../lib/http";
import { AuthContext, AuthState } from "./auth-context";

import { isAuthorEntry } from "../features/publisher/publisherEntry";

const authorMode = isAuthorEntry(window.location.pathname, config.basePath);
const loginUri = window.location.origin + window.location.pathname;
const kc = new Keycloak({
  url: config.keycloak.url,
  realm: authorMode ? config.authorKeycloak.realm : config.keycloak.realm,
  clientId: authorMode
    ? config.authorKeycloak.clientId
    : config.keycloak.clientId,
});

// React StrictMode can replay the effect; a PKCE callback must be consumed once.
let initialization: Promise<boolean> | undefined;

export function AuthProvider({ children }: PropsWithChildren) {
  const [state, setState] = useState({
    ready: config.useMocks,
    authenticated: config.useMocks,
  });
  const [profile, setProfile] = useState<{
    userId: string;
    username: string;
    roles: string[];
  }>({
    userId: config.useMocks ? "demo-admin" : "unknown",
    username: config.useMocks ? "Demonstração" : "admin",
    roles: config.useMocks ? ["admin"] : [],
  });

  useEffect(() => {
    if (config.useMocks) return;
    let mounted = true;
    initialization ??= Promise.resolve().then(() =>
      kc.init({
        onLoad: "login-required",
        pkceMethod: "S256",
        checkLoginIframe: false,
        redirectUri: loginUri,
      }),
    );
    initialization
      .then(async (authenticated) => {
        if (!mounted) return;
        const parsed = kc.tokenParsed as Record<string, unknown> | undefined;
        const realmAccess =
          (parsed?.realm_access as { roles?: string[] } | undefined)?.roles ??
          [];
        const groups = Array.isArray(parsed?.groups)
          ? parsed.groups.filter(
              (group): group is string => typeof group === "string",
            )
          : [];
        setProfile({
          userId: (parsed?.sub as string) ?? "unknown",
          username: (parsed?.preferred_username as string) ?? "admin",
          roles: [...new Set([...realmAccess, ...groups])],
        });
        setAccessToken(kc.token);
        setState({ ready: true, authenticated });
      })
      .catch((error: unknown) => {
        if (!mounted) return;
        console.error("BookRush session initialization failed", error);
        setAccessToken(undefined);
        setState({ ready: true, authenticated: false });
      });
    const timer = window.setInterval(
      () =>
        kc
          .updateToken(45)
          .then(() => setAccessToken(kc.token))
          .catch(() => kc.login({ redirectUri: loginUri })),
      30000,
    );
    return () => {
      mounted = false;
      window.clearInterval(timer);
    };
  }, []);

  const value = useMemo<AuthState>(
    () => ({
      ready: state.ready,
      authenticated: state.authenticated,
      token: config.useMocks ? "mock-token" : kc.token,
      userId: profile.userId,
      username: profile.username,
      roles: profile.roles,
      login: () => {
        if (config.useMocks) return;
        void kc.login({ redirectUri: loginUri });
      },
      logout: () => {
        setAccessToken(undefined);
        if (config.useMocks) location.reload();
        else
          void kc.logout({
            redirectUri: authorMode ? config.publicAppUrl : location.origin,
          });
      },
    }),
    [state, profile],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
