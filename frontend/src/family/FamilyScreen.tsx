import { useCallback, useEffect, useMemo, useState } from "react";
import {
  cancelInvitation,
  createHousehold,
  createInviteAddress,
  inviteMember,
  isMemberHousehold,
  isRecipientCode,
  loadHousehold,
  loadHouseholdInvitations,
  loadReceivedInvitations,
  newIdempotencyKey,
  removeMember,
  respondToInvitation,
  authorizeSupervision,
  revokeSupervision,
  supervisionReadScope,
  tokenHasScope,
  updateSupervisionScopes,
  loadBookTitles,
  loadSupervisedSection,
  requiredSupervisionScope,
  type MemberActivity,
  type SupervisedBook,
  type SupervisedComment,
  type SupervisedDay,
  type SupervisionScope,
  type Household,
  type HouseholdInvitation,
} from "../../../packages/session/family";
import {
  cancelSubscription,
  checkoutPremiumFamily,
  loadSubscription,
  type Subscription,
} from "../../../packages/session/subscription";
import type {
  Invitation,
  InviteAddress,
  Request as SessionRequest,
} from "../../../packages/session/session";
import { authClient } from "../auth";
import { FamilyPanels } from "./FamilyPanels";

/**
 * Supervised reading data for each minor with an active supervision, limited to the
 * scopes the holder granted. Failures stay inside the section that failed.
 */
async function loadActivity(
  request: SessionRequest,
  family: Household,
): Promise<Record<string, MemberActivity>> {
  const result: Record<string, MemberActivity> = {};
  await Promise.all(
    (family.supervisions ?? [])
      .filter(
        (item) =>
          item.minor === true &&
          item.state === "ACTIVE" &&
          Boolean(item.grantId),
      )
      .map(async (item) => {
        const scopes = item.scopes;
        // The reader services address supervised reading by the current grant id.
        const grantId = item.grantId as string;
        const [books, days, comments] = await Promise.all([
          scopes.includes("BOOKS_ACCESSED")
            ? loadSupervisedSection<SupervisedBook>(
                request,
                grantId,
                "BOOKS_ACCESSED",
              )
            : undefined,
          scopes.includes("READING_ACTIVITY")
            ? loadSupervisedSection<SupervisedDay>(
                request,
                grantId,
                "READING_ACTIVITY",
              )
            : undefined,
          scopes.includes("COMMENTS")
            ? loadSupervisedSection<SupervisedComment>(
                request,
                grantId,
                "COMMENTS",
              )
            : undefined,
        ]);
        const bookIds = [
          ...(books?.status === "ok"
            ? books.items.map((entry) => entry.bookId)
            : []),
          ...(comments?.status === "ok"
            ? comments.items.map((entry) => entry.bookId)
            : []),
        ];
        result[item.memberId] = {
          books,
          days,
          comments,
          titles: await loadBookTitles(bookIds),
        };
      }),
  );
  return result;
}

/** Family tab container: loads the shared state and runs the family actions. */
export function FamilyScreen() {
  const request = useMemo(() => authClient.fetch.bind(authClient), []);
  const [subscription, setSubscription] = useState<Subscription>();
  const [household, setHousehold] = useState<Household | null>();
  const [invitations, setInvitations] = useState<HouseholdInvitation[]>([]);
  const [received, setReceived] = useState<Invitation[]>([]);
  const [address, setAddress] = useState<InviteAddress>();
  const [recipientCode, setRecipientCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [drafts, setDrafts] = useState<Record<string, SupervisionScope[]>>({});
  const [activity, setActivity] = useState<Record<string, MemberActivity>>({});
  const [scopeMissing, setScopeMissing] = useState(false);

  const refresh = useCallback(async () => {
    const current = await loadSubscription(request);
    setSubscription(current);
    const family = await loadHousehold(request);
    setHousehold(family);
    if (family && !isMemberHousehold(family)) {
      setInvitations(await loadHouseholdInvitations(request, family.id));
    } else {
      setInvitations([]);
    }
    setReceived(family ? [] : await loadReceivedInvitations(request));
    setActivity(
      family && !isMemberHousehold(family)
        ? await loadActivity(request, family)
        : {},
    );
    // A session opened before the supervision scope existed keeps its old token, and
    // the minor's data then answers 403 until the holder signs in again.
    setScopeMissing(
      !tokenHasScope(await authClient.accessToken(), supervisionReadScope),
    );
  }, [request]);

  useEffect(() => {
    refresh().catch((cause: unknown) =>
      setError(
        cause instanceof Error ? cause.message : "Falha ao carregar a família.",
      ),
    );
  }, [refresh]);

  async function run(action: () => Promise<void>, success: string) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await action();
      await refresh();
      setNotice(success);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Falha na operação.");
    } finally {
      setBusy(false);
    }
  }

  const actions = {
    generateCode: () =>
      void run(async () => {
        setAddress(await createInviteAddress(request));
      }, "Código gerado."),
    copyCode: () => {
      if (!address) return;
      void navigator.clipboard?.writeText(address.code);
      setNotice("Código copiado.");
    },
    accept: (invitationId: string) =>
      void run(
        () => respondToInvitation(request, invitationId, "accept"),
        "Convite aceito. Você agora é membro da família.",
      ),
    decline: (invitationId: string) =>
      void run(
        () => respondToInvitation(request, invitationId, "decline"),
        "Convite recusado.",
      ),
    checkout: () =>
      void run(async () => {
        await checkoutPremiumFamily(request, newIdempotencyKey());
        const current = await loadSubscription(request);
        if (current.premiumFamily && (await loadHousehold(request)) === null) {
          await createHousehold(request);
        }
      }, "Assinatura confirmada. Bem-vindo ao Premium Família."),
    createFamily: () =>
      void run(async () => {
        await createHousehold(request);
      }, "Família criada."),
    removeMember: (member: Household["members"][number]) => {
      if (!household) return;
      if (!window.confirm("Remover este membro da família?")) return;
      void run(
        () => removeMember(request, household.id, member),
        "Membro removido.",
      );
    },
    toggleScope: (memberId: string, scope: SupervisionScope) =>
      setDrafts((current) => {
        if (scope === requiredSupervisionScope) return current;
        const granted = household?.supervisions?.find(
          (item) => item.memberId === memberId,
        )?.scopes;
        const picked =
          current[memberId] ??
          (granted && granted.length > 0
            ? granted
            : [requiredSupervisionScope]);
        const next = picked.includes(scope)
          ? picked.filter((item) => item !== scope)
          : [...picked, scope];
        return { ...current, [memberId]: next };
      }),
    authorizeSupervision: (member: Household["members"][number]) => {
      if (!household) return;
      const granted = household.supervisions?.find(
        (item) => item.memberId === member.id,
      )?.scopes;
      const scopes =
        drafts[member.id] ??
        (granted && granted.length > 0 ? granted : [requiredSupervisionScope]);
      void run(
        () => authorizeSupervision(request, household.id, member.id, scopes),
        "Acompanhamento autorizado. O acesso do menor começa em cerca de um minuto.",
      );
    },
    saveScopes: (member: Household["members"][number]) => {
      if (!household) return;
      const scopes = drafts[member.id];
      if (!scopes) return;
      void run(async () => {
        await updateSupervisionScopes(request, household.id, member.id, scopes);
        setDrafts((current) => {
          const next = { ...current };
          delete next[member.id];
          return next;
        });
      }, "Acessos atualizados. A mudança vale a partir de agora.");
    },
    revokeSupervision: (member: Household["members"][number]) => {
      if (!household) return;
      if (
        !window.confirm(
          "Encerrar o acompanhamento deste membro? Ele perde o acesso ao BookRush até você autorizar de novo.",
        )
      )
        return;
      void run(
        () => revokeSupervision(request, household.id, member.id),
        "Acompanhamento encerrado. O menor perde o acesso até nova autorização.",
      );
    },
    invite: () => {
      if (!household) return;
      const code = recipientCode.trim();
      if (!isRecipientCode(code)) {
        setError("Confira o código do convidado.");
        return;
      }
      void run(async () => {
        await inviteMember(request, household.id, code, newIdempotencyKey());
        setRecipientCode("");
      }, "Convite enviado.");
    },
    setRecipientCode,
    cancelInvitation: (invitationId: string) => {
      if (!household) return;
      void run(
        () => cancelInvitation(request, household.id, invitationId),
        "Convite cancelado.",
      );
    },
    cancelSubscription: () => {
      if (
        !window.confirm(
          "Cancelar a assinatura Premium Família ao fim do período?",
        )
      )
        return;
      void run(() => cancelSubscription(request), "Cancelamento agendado.");
    },
  };

  return (
    <FamilyPanels
      drafts={drafts}
      activity={activity}
      reloginNeeded={
        scopeMissing &&
        (household?.supervisions ?? []).some(
          (item) => item.minor === true && item.state === "ACTIVE",
        )
      }
      onRelogin={() => void authClient.login("/")}
      subscription={subscription}
      household={household}
      invitations={invitations}
      received={received}
      address={address}
      recipientCode={recipientCode}
      busy={busy}
      error={error}
      notice={notice}
      actions={actions}
    />
  );
}
