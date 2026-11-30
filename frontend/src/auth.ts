import {
  sessionPath,
  inviteAddressPath,
  invitationsPath,
} from "../../packages/session/session";
import { User, UserManager, WebStorageStateStore } from "oidc-client-ts";

const authority =
  import.meta.env.VITE_OIDC_AUTHORITY ??
  "https://keycloak-bookrush.jteodoro.tec.br/realms/bookrush";
const clientId = import.meta.env.VITE_OIDC_CLIENT_ID ?? "bookrush-web";
const origin = window.location.origin;

function safeReturnTo(value: unknown): string {
  if (
    typeof value !== "string" ||
    !value.startsWith("/") ||
    value.startsWith("//") ||
    value.includes("\\")
  )
    return "/";
  return value;
}

const manager = new UserManager({
  authority,
  client_id: clientId,
  redirect_uri: `${origin}/auth/callback`,
  post_logout_redirect_uri: origin,
  silent_redirect_uri: `${origin}/auth/silent-callback`,
  response_type: "code",
  scope:
    "openid profile email bookrush.catalog.read session.view family.invites supervision.read",
  // Keep the session scoped to this browser profile, while allowing the
  // short-lived PKCE transaction to survive a callback opened in another tab.
  // oidc-client-ts removes the transaction after the callback is consumed.
  userStore: new WebStorageStateStore({ store: window.sessionStorage }),
  stateStore: new WebStorageStateStore({ store: window.localStorage }),
  automaticSilentRenew: false,
  loadUserInfo: false,
});

let refreshInFlight: Promise<User | null> | null = null;
let activeUser: User | null = null;
let identityGeneration = 0;
// React StrictMode replays mount effects in development. A callback code is
// single-use: every caller must await the same exchange, including failures.
let callbackInFlight: Promise<{ user: User; returnTo: string }> | null = null;
let silentCallbackInFlight: Promise<void> | null = null;

async function refreshSession(): Promise<User | null> {
  if (!refreshInFlight) {
    const generation = identityGeneration;
    refreshInFlight = manager
      .signinSilent()
      .then((user) => {
        if (generation !== identityGeneration) return null;
        activeUser = user;
        return user;
      })
      .catch(async () => {
        if (generation !== identityGeneration) return null;
        activeUser = null;
        await manager.removeUser();
        return null;
      })
      .finally(() => {
        refreshInFlight = null;
      });
  }
  return refreshInFlight;
}

type ProductGate = {
  signal: () => AbortSignal | undefined;
  observe: (status: number) => void;
};
let productGate: ProductGate | undefined;
export function setProductGate(gate: ProductGate) {
  productGate = gate;
}

/**
 * Supervised reading data is a feature of the family tab. A failure there must not
 * be read as a session or product denial: the gate would refresh the session and
 * remount the whole reader, which sends the user back to the start.
 */
function featureDataPath(path: string) {
  return /^\/api\/v1\/reader\/supervision\/[^/]+\/(history|comments)$/.test(
    path,
  );
}

function minimalPath(path: string) {
  return (
    path === sessionPath ||
    path === inviteAddressPath ||
    path === invitationsPath ||
    /^\/api\/v1\/family\/invitations\/[^/]+\/(accept|decline)$/.test(path)
  );
}

export type AuthState = {
  status: "anonymous" | "loading" | "authenticated" | "error";
  user?: User;
  error?: string;
};

export const authClient = {
  registrationUrl(): string {
    const url = new URL(`${authority}/protocol/openid-connect/registrations`);
    url.searchParams.set("client_id", clientId);
    url.searchParams.set("response_type", "code");
    url.searchParams.set("scope", "openid");
    // Registration is a Keycloak-managed flow. After creating the account the
    // user returns to the public app and can enter through the normal PKCE flow.
    url.searchParams.set("redirect_uri", origin);
    return url.toString();
  },
  async currentUser(): Promise<User | null> {
    if (activeUser) return activeUser;
    activeUser = await manager.getUser();
    return activeUser;
  },
  async login(returnTo: string): Promise<void> {
    ++identityGeneration;
    await manager.signinRedirect({
      prompt: "login",
      state: { returnTo: safeReturnTo(returnTo) },
    });
  },
  callback(): Promise<{ user: User; returnTo: string }> {
    if (!callbackInFlight) {
      callbackInFlight = manager
        .signinRedirectCallback(window.location.href)
        .then((user) => {
          activeUser = user;
          const state = user.state as { returnTo?: unknown } | undefined;
          return { user, returnTo: safeReturnTo(state?.returnTo) };
        });
    }
    return callbackInFlight;
  },
  silentCallback(): Promise<void> {
    if (!silentCallbackInFlight)
      silentCallbackInFlight = manager.signinSilentCallback();
    return silentCallbackInFlight;
  },
  async logout(): Promise<void> {
    const current = activeUser;
    ++identityGeneration;
    activeUser = null;
    await manager.removeUser();
    await manager.signoutRedirect({ id_token_hint: current?.id_token });
  },
  async accessToken(): Promise<string | undefined> {
    const user = await this.ensureFresh();
    return user?.access_token;
  },
  async ensureFresh(): Promise<User | null> {
    const current = await this.currentUser();
    if (
      !current ||
      !current.expires_at ||
      current.expires_at > Math.floor(Date.now() / 1000) + 30
    )
      return current;
    return refreshSession();
  },
  async fetch(input: string, init?: RequestInit): Promise<Response> {
    const url = new URL(input, origin);
    if (url.origin !== origin || !url.pathname.startsWith("/api/"))
      throw new Error("A API deve ser same-origin e allowlisted.");
    const gate =
      minimalPath(url.pathname) || featureDataPath(url.pathname)
        ? undefined
        : productGate;
    const accessSignal = gate?.signal();
    if (gate && !accessSignal)
      throw new DOMException(
        "Product access requires a live session",
        "AbortError",
      );
    const signal =
      accessSignal && init?.signal
        ? AbortSignal.any([accessSignal, init.signal])
        : (accessSignal ?? init?.signal);
    const token = await this.accessToken();
    signal?.throwIfAborted();
    const headers = new Headers(init?.headers);
    if (token) headers.set("Authorization", `Bearer ${token}`);
    let response = await fetch(url, { ...init, headers, signal });
    // A renovação preventiva cobre a maior parte dos casos, mas uma requisição
    // pode cruzar a fronteira de expiração entre ensureFresh() e o servidor.
    // Tente uma única renovação e repetição para evitar transformar expiração
    // normal em falha silenciosa de thumbnails e demais imagens protegidas.
    const retryable = ["GET", "HEAD", "OPTIONS"].includes(
      (init?.method ?? "GET").toUpperCase(),
    );
    if (response.status === 401 && token && retryable) {
      const refreshed = await refreshSession();
      if (refreshed?.access_token && refreshed.access_token !== token) {
        headers.set("Authorization", `Bearer ${refreshed.access_token}`);
        response = await fetch(url, { ...init, headers, signal });
      }
    }
    if (!signal?.aborted && gate === productGate)
      gate?.observe(response.status);
    return response;
  },
  async imageUrl(input: string): Promise<string | undefined> {
    const url = new URL(input, origin);
    if (url.origin !== origin) throw new Error("Imagem deve ser same-origin.");
    // The catalog thumbnail endpoint is protected and redirects to a
    // presigned storage URL. Authenticate the same-origin hop through the API
    // client; the browser then follows the redirect without leaking the bearer
    // to the storage host.
    try {
      const response = await authClient.fetch(url.toString(), {
        cache: "no-store",
      });
      if (!response.ok) return undefined;
      return URL.createObjectURL(await response.blob());
    } catch {
      // A failed storage redirect/CORS request must leave the book's existing
      // cover fallback available instead of rejecting the entire feed.
      return undefined;
    }
  },
};

export { safeReturnTo };
