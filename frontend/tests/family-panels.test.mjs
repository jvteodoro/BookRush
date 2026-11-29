import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { test } from "node:test";
import { URL, fileURLToPath } from "node:url";
import { build } from "esbuild";

// Map the shared UI aliases the same way the package exports them (components/*.tsx).
const uiAlias = {
  name: "bookrush-ui-alias",
  setup(builder) {
    builder.onResolve({ filter: /^@bookrush\/ui\// }, (args) => ({
      path: fileURLToPath(
        new URL(
          `../../packages/ui/src/components/${args.path.slice("@bookrush/ui/".length)}.tsx`,
          import.meta.url,
        ),
      ),
    }));
  },
};

// Render the real presentational family component (no hooks, no auth) for each state.
const result = await build({
  entryPoints: [
    fileURLToPath(new URL("../src/family/FamilyPanels.tsx", import.meta.url)),
  ],
  bundle: true,
  write: false,
  platform: "browser",
  format: "esm",
  jsx: "automatic",
  nodePaths: [fileURLToPath(new URL("../node_modules", import.meta.url))],
  plugins: [uiAlias],
  define: { "process.env.NODE_ENV": '"test"' },
});
const { FamilyPanels } = await import(
  `data:text/javascript;base64,${Buffer.from(result.outputFiles[0].text).toString("base64")}`
);

const noop = () => {};
const actions = {
  generateCode: noop,
  copyCode: noop,
  accept: noop,
  decline: noop,
  checkout: noop,
  createFamily: noop,
  removeMember: noop,
  toggleScope: noop,
  authorizeSupervision: noop,
  revokeSupervision: noop,
  invite: noop,
  setRecipientCode: noop,
  cancelInvitation: noop,
  cancelSubscription: noop,
};
const base = {
  invitations: [],
  received: [],
  recipientCode: "",
  busy: false,
  error: "",
  notice: "",
  drafts: {},
  activity: {},
  actions,
};
const free = {
  plan: "FREE",
  planVersion: 1,
  state: "FREE",
  effectiveUntil: null,
  version: 0,
  publishBooks: false,
  premiumFamily: false,
  additionalSeats: 0,
};
const active = {
  plan: "PREMIUM",
  planVersion: 1,
  state: "ACTIVE",
  effectiveUntil: "2026-12-27T07:47:44Z",
  version: 1,
  publishBooks: true,
  premiumFamily: true,
  additionalSeats: 5,
};
const owner = {
  id: "049f2dee-e09f-4c15-8137-b803c95e700e",
  role: "OWNER",
  additionalSeats: 5,
  occupiedOrReserved: 1,
  members: [
    {
      id: "d8a8fe71-5c30-4a67-9a74-962931ae56b7",
      state: "ACTIVE",
      delegationEnabled: false,
      version: 2,
      permissionVersion: 0,
    },
  ],
};
const member = {
  id: "049f2dee-e09f-4c15-8137-b803c95e700e",
  role: "MEMBER",
  additionalSeats: 5,
  occupiedOrReserved: 2,
  members: [],
};
const render = (props) =>
  renderToStaticMarkup(createElement(FamilyPanels, { ...base, ...props }));

test("loading state shows only the loading status", () => {
  const html = render({});
  assert.match(html, /Carregando família/);
  assert.doesNotMatch(html, /Gerar código/);
});

test("guest without family sees the code, the inbox and the plan offer", () => {
  const html = render({ subscription: free, household: null });
  assert.match(html, /Gerar código/);
  assert.match(html, /Nenhum convite recebido/);
  assert.match(html, /Assinar Premium Família/);
  assert.doesNotMatch(html, /Convidar alguém/);
  assert.doesNotMatch(html, /Remover/);
});

test("guest shows the generated code and copy action", () => {
  const html = render({
    subscription: free,
    household: null,
    address: {
      code: "c476d684-64e4-4392-a375-ade5bd64e251",
      expiresAt: "2026-12-04T09:30:12Z",
    },
  });
  assert.match(html, /c476d684-64e4-4392-a375-ade5bd64e251/);
  assert.match(html, /Copiar código/);
});

test("only pending received invitations can be accepted or declined", () => {
  const pending = {
    id: "inv-1",
    state: "PENDING",
    expiresAt: "2026-12-04T09:30:12Z",
  };
  const html = render({
    subscription: free,
    household: null,
    received: [pending],
  });
  assert.match(html, /<button[^>]*>Aceitar<\/button>/);
  assert.doesNotMatch(html, /<button[^>]*disabled=""[^>]*>Aceitar<\/button>/);
  const answered = {
    id: "inv-2",
    state: "ACCEPTED",
    expiresAt: "2026-12-04T09:30:12Z",
  };
  const done = render({
    subscription: free,
    household: null,
    received: [answered],
  });
  assert.match(done, /<button[^>]*disabled=""[^>]*>Aceitar<\/button>/);
  assert.match(done, /<button[^>]*disabled=""[^>]*>Recusar<\/button>/);
});

test("premium holder without family is offered to create one", () => {
  const html = render({ subscription: active, household: null });
  assert.match(html, /Crie sua família/);
  assert.match(html, /Criar família/);
  assert.doesNotMatch(html, /Assinar Premium Família/);
});

test("member sees the membership state and no holder controls", () => {
  const html = render({ subscription: free, household: member });
  assert.match(html, /Você faz parte de uma família/);
  assert.match(html, /br-account-number">2</);
  assert.match(html, /VAGAS TOTAIS/);
  assert.match(html, /br-account-number">5</);
  assert.doesNotMatch(html, /Convidar alguém/);
  assert.doesNotMatch(html, /Remover/);
  assert.doesNotMatch(html, /Gerar código/);
});

test("holder sees members, seats, invite form and cancel subscription", () => {
  const html = render({ subscription: active, household: owner });
  assert.match(html, /br-account-number">1</);
  assert.match(html, /de 5/);
  assert.match(html, /MEMBRO · ATIVO/);
  assert.match(html, /Convidar alguém/);
  assert.match(html, /Cancelar assinatura/);
  assert.doesNotMatch(html, /Gerar código/);
});

test("error and notice messages are rendered for the user", () => {
  const html = render({
    subscription: free,
    household: null,
    error: "Falha de teste",
    notice: "Tudo certo",
  });
  assert.match(html, /role="alert"[^>]*>Falha de teste/);
  assert.match(html, /role="status"[^>]*>Tudo certo/);
});

const minorId = owner.members[0].id;
const minor = (overrides = {}) => ({
  memberId: minorId,
  minor: true,
  state: null,
  scopes: [],
  effectiveUntil: null,
  ...overrides,
});

test("adult member shows no authorization controls", () => {
  const html = render({
    subscription: active,
    household: { ...owner, supervisions: [minor({ minor: false })] },
  });
  assert.match(html, /Adulto/);
  assert.match(html, /Adultos não precisam de acompanhamento/);
  assert.doesNotMatch(html, /Autorizar com estes acessos/);
  assert.doesNotMatch(html, /Encerrar acompanhamento/);
});

test("unverified age shows no authorization controls", () => {
  const html = render({
    subscription: active,
    household: { ...owner, supervisions: [minor({ minor: null })] },
  });
  assert.match(html, /Idade não verificada/);
  assert.doesNotMatch(html, /Autorizar com estes acessos/);
});

test("minor without supervision can choose scopes and authorize them", () => {
  const html = render({
    subscription: active,
    household: { ...owner, supervisions: [minor()] },
    drafts: { [minorId]: ["PRODUCT_ACCESS", "COMMENTS"] },
  });
  assert.match(html, /Sem acompanhamento/);
  assert.match(html, /Autorizar com estes acessos/);
  assert.match(html, /<input type="checkbox"[^>]*checked=""[^>]*\/>/);
  assert.match(html, /Comentários/);
  assert.doesNotMatch(html, /Encerrar acompanhamento/);
});

test("required product access scope is shown as selected and cannot be unchecked", () => {
  const html = render({
    subscription: active,
    household: { ...owner, supervisions: [minor()] },
    drafts: { [minorId]: [] },
  });
  const required =
    html.match(/<input type="checkbox"[^>]*disabled=""[^>]*\/>/g) ?? [];
  assert.equal(required.length, 1);
  assert.match(required[0], /checked=""/);
});

test("active supervision lists the granted scopes read-only and offers to end it", () => {
  const html = render({
    subscription: active,
    household: {
      ...owner,
      supervisions: [
        minor({
          state: "ACTIVE",
          scopes: ["PRODUCT_ACCESS", "COMMENTS"],
          effectiveUntil: "2028-05-05T00:00:00Z",
        }),
      ],
    },
  });
  assert.match(html, /Acompanhamento ativo até/);
  assert.match(html, /Você acompanha: Acesso ao BookRush, Comentários/);
  assert.match(html, /Encerrar acompanhamento/);
  assert.doesNotMatch(html, /Autorizar com estes acessos/);
  assert.match(html, /Salvar acessos/);
  assert.match(html, /<input type="checkbox"[^>]*checked=""/);
});

test("active supervision shows the books, activity and comments the holder may see", () => {
  const html = render({
    subscription: active,
    household: {
      ...owner,
      supervisions: [
        minor({
          state: "ACTIVE",
          scopes: ["BOOKS_ACCESSED", "READING_ACTIVITY", "COMMENTS"],
          effectiveUntil: "2028-05-05T00:00:00Z",
        }),
      ],
    },
    activity: {
      [minorId]: {
        books: {
          status: "ok",
          items: [{ bookId: "b1", accessedAt: "2026-11-28T10:00:00Z" }],
        },
        days: {
          status: "ok",
          items: [{ date: "2026-11-28", minutes: 42, sessions: 2 }],
        },
        comments: {
          status: "ok",
          items: [
            {
              id: "c1",
              bookId: "b1",
              body: "Gostei muito",
              createdAt: "2026-11-28T11:00:00Z",
            },
          ],
        },
        titles: { b1: "Dom Casmurro" },
      },
    },
  });
  assert.match(html, /Livros acessados/);
  assert.match(html, /Dom Casmurro/);
  assert.match(html, /42 min · 2 sessões/);
  assert.match(html, /Gostei muito/);
});

test("a failed data source shows its own message and does not hide the rest", () => {
  const html = render({
    subscription: active,
    household: {
      ...owner,
      supervisions: [
        minor({ state: "ACTIVE", scopes: ["BOOKS_ACCESSED", "COMMENTS"] }),
      ],
    },
    activity: {
      [minorId]: {
        books: {
          status: "error",
          message:
            "Os dados não estão disponíveis no momento. Tente novamente mais tarde.",
        },
        comments: { status: "ok", items: [] },
        titles: {},
      },
    },
  });
  assert.match(html, /Os dados não estão disponíveis no momento/);
  assert.match(html, /Nada registrado ainda/);
});

test("scope data is not shown for scopes the holder did not grant", () => {
  const html = render({
    subscription: active,
    household: {
      ...owner,
      supervisions: [minor({ state: "ACTIVE", scopes: ["PRODUCT_ACCESS"] })],
    },
  });
  assert.doesNotMatch(html, /<h4>Livros acessados<\/h4>/);
  assert.doesNotMatch(html, /<h4>Atividade de leitura<\/h4>/);
  assert.doesNotMatch(html, /<h4>Comentários<\/h4>/);
});

test("active supervision without product access warns that the minor stays blocked", () => {
  const html = render({
    subscription: active,
    household: {
      ...owner,
      supervisions: [minor({ state: "ACTIVE", scopes: ["COMMENTS"] })],
    },
  });
  assert.match(html, /Sem acesso ao BookRush: o menor continua bloqueado/);
  const ok = render({
    subscription: active,
    household: {
      ...owner,
      supervisions: [minor({ state: "ACTIVE", scopes: ["PRODUCT_ACCESS"] })],
    },
  });
  assert.doesNotMatch(ok, /continua bloqueado/);
});

test("active supervision lets the holder change the scopes and saves only when they differ", () => {
  const activeMinor = {
    ...owner,
    supervisions: [
      minor({
        state: "ACTIVE",
        scopes: ["PRODUCT_ACCESS", "COMMENTS"],
        effectiveUntil: "2028-05-05T00:00:00Z",
      }),
    ],
  };
  const unchanged = render({ subscription: active, household: activeMinor });
  assert.match(unchanged, /Salvar acessos<\/button>/);
  assert.match(
    unchanged,
    /<button[^>]*disabled=""[^>]*>Salvar acessos<\/button>/,
  );
  const changed = render({
    subscription: active,
    household: activeMinor,
    drafts: { [minorId]: ["PRODUCT_ACCESS", "BOOKS_ACCESSED"] },
  });
  assert.match(changed, /<button[^>]*>Salvar acessos<\/button>/);
  assert.doesNotMatch(
    changed,
    /<button[^>]*disabled=""[^>]*>Salvar acessos<\/button>/,
  );
});

test("holder is asked to sign in again when the session lacks the supervision scope", () => {
  const withMinor = {
    ...owner,
    supervisions: [minor({ state: "ACTIVE", scopes: ["PRODUCT_ACCESS"] })],
  };
  const needed = render({
    subscription: active,
    household: withMinor,
    reloginNeeded: true,
    onRelogin: noop,
  });
  assert.match(needed, /Entrar novamente/);
  const fine = render({
    subscription: active,
    household: withMinor,
    reloginNeeded: false,
    onRelogin: noop,
  });
  assert.doesNotMatch(fine, /Entrar novamente/);
});
