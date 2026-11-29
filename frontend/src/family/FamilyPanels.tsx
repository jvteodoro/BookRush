import { Chip } from "@bookrush/ui/Chip";
import { Input } from "@bookrush/ui/Input";
import { Notice } from "@bookrush/ui/Notice";
import { Button } from "../components/ui/Button";
import { Card } from "../components/ui/Card";
import {
  canRespondToInvitation,
  familyView,
  freeSeats,
  invitationStateLabel,
  memberStateLabel,
  supervisionFor,
  supervisionScopes,
  supervisionStateLabel,
  type Household,
  type HouseholdInvitation,
  type SupervisionScope,
} from "../../../packages/session/family";
import {
  premiumFamilyBenefits,
  subscriptionStateLabel,
  type Subscription,
} from "../../../packages/session/subscription";
import type {
  Invitation,
  InviteAddress,
} from "../../../packages/session/session";

export type FamilyActions = {
  generateCode: () => void;
  copyCode: () => void;
  accept: (invitationId: string) => void;
  decline: (invitationId: string) => void;
  checkout: () => void;
  createFamily: () => void;
  removeMember: (member: Household["members"][number]) => void;
  toggleScope: (memberId: string, scope: SupervisionScope) => void;
  authorizeSupervision: (member: Household["members"][number]) => void;
  revokeSupervision: (member: Household["members"][number]) => void;
  invite: () => void;
  setRecipientCode: (value: string) => void;
  cancelInvitation: (invitationId: string) => void;
  cancelSubscription: () => void;
};

export type FamilyPanelsProps = {
  subscription?: Subscription;
  household?: Household | null;
  invitations: HouseholdInvitation[];
  received: Invitation[];
  address?: InviteAddress;
  recipientCode: string;
  busy: boolean;
  error: string;
  notice: string;
  drafts: Record<string, SupervisionScope[]>;
  actions: FamilyActions;
};

const dateTime = (value: string) => new Date(value).toLocaleString("pt-BR");
const date = (value: string) => new Date(value).toLocaleDateString("pt-BR");

const scopeLabel = (scope: SupervisionScope) =>
  supervisionScopes.find((item) => item.value === scope)?.label ?? scope;

/** Family tab: the same account-page layout used by the rest of the reader. */
export function FamilyPanels({
  subscription,
  household,
  invitations,
  received,
  address,
  recipientCode,
  busy,
  error,
  notice,
  drafts,
  actions,
}: FamilyPanelsProps) {
  const view = familyView(subscription, household);
  const loading = view === "loading";
  const member = view === "member";
  const owner = view === "owner";
  const guest = view === "guest";

  return (
    <section className="br-account-page" aria-label="Família">
      <div className="br-account-heading">
        <span className="br-kicker">FAMÍLIA PREMIUM</span>
        <h1>Família</h1>
        <p className="br-muted">
          {owner
            ? "Gerencie os membros, os convites e o acompanhamento."
            : member
              ? "Veja o estado da sua participação na família."
              : "Entre em uma família ou assine o Premium Família."}
        </p>
      </div>

      {error && (
        <Notice as="p" role="alert">
          {error}
        </Notice>
      )}
      {notice && (
        <Notice as="p" role="status">
          {notice}
        </Notice>
      )}
      {loading && (
        <p className="br-muted" role="status">
          Carregando família…
        </p>
      )}

      {member && household && (
        <Card className="br-account-panel">
          <h2>Você faz parte de uma família</h2>
          <p className="br-muted">
            O titular da família gerencia os membros e as autorizações de
            acompanhamento.
          </p>
          <div className="br-account-stats">
            <Card className="br-account-stat">
              <span className="br-kicker">VAGAS OCUPADAS</span>
              <span className="br-account-number">
                {household.occupiedOrReserved}
              </span>
            </Card>
            <Card className="br-account-stat">
              <span className="br-kicker">VAGAS TOTAIS</span>
              <span className="br-account-number">
                {household.additionalSeats}
              </span>
            </Card>
          </div>
        </Card>
      )}

      {guest && (
        <>
          <Card className="br-account-panel">
            <h2>Meu código de convite</h2>
            <p className="br-muted">
              Envie este código ao titular da família para ser convidado.
            </p>
            <div className="br-account-actions">
              <Button onClick={actions.generateCode} disabled={busy}>
                Gerar código
              </Button>
            </div>
            {address && (
              <Card className="br-account-stat">
                <span className="br-kicker">CÓDIGO</span>
                <span>{address.code}</span>
                <span className="br-muted">
                  Válido até {dateTime(address.expiresAt)}
                </span>
                <div className="br-account-actions">
                  <Button variant="ghost" onClick={actions.copyCode}>
                    Copiar código
                  </Button>
                </div>
              </Card>
            )}
          </Card>

          <Card className="br-account-panel">
            <h2>Convites recebidos</h2>
            {received.length === 0 && (
              <p className="br-muted">Nenhum convite recebido.</p>
            )}
            {received.map((invitation) => (
              <div key={invitation.id} className="br-account-actions">
                <span>
                  {invitationStateLabel(invitation.state)} · válido até{" "}
                  {dateTime(invitation.expiresAt)}
                </span>
                <Button
                  disabled={busy || !canRespondToInvitation(invitation)}
                  onClick={() => actions.accept(invitation.id)}
                >
                  Aceitar
                </Button>
                <Button
                  variant="ghost"
                  disabled={busy || !canRespondToInvitation(invitation)}
                  onClick={() => actions.decline(invitation.id)}
                >
                  Recusar
                </Button>
              </div>
            ))}
          </Card>

          <Card className="br-account-panel">
            <h2>Premium Família</h2>
            <ul>
              {premiumFamilyBenefits.map((benefit) => (
                <li key={benefit}>{benefit}</li>
              ))}
            </ul>
            <p className="br-muted">
              Assinatura simulada: nenhum pagamento real é feito neste ambiente.
            </p>
            <div className="br-account-actions">
              <Button onClick={actions.checkout} disabled={busy}>
                Assinar Premium Família
              </Button>
            </div>
          </Card>
        </>
      )}

      {view === "premium-without-family" && (
        <Card className="br-account-panel">
          <h2>Crie sua família</h2>
          <p className="br-muted">
            Você já tem o Premium Família. Crie a família para convidar membros.
          </p>
          <div className="br-account-actions">
            <Button onClick={actions.createFamily} disabled={busy}>
              Criar família
            </Button>
          </div>
        </Card>
      )}

      {owner && household && (
        <>
          <div className="br-account-stats">
            <Card className="br-account-stat">
              <span className="br-kicker">VAGAS OCUPADAS</span>
              <span className="br-account-number">
                {household.occupiedOrReserved}
              </span>
              <span className="br-muted">de {household.additionalSeats}</span>
            </Card>
            <Card className="br-account-stat">
              <span className="br-kicker">VAGAS LIVRES</span>
              <span className="br-account-number">{freeSeats(household)}</span>
            </Card>
          </div>

          <Card className="br-account-panel">
            <h2>Membros</h2>
            {household.members.length === 0 && (
              <p className="br-muted">Nenhum membro ainda.</p>
            )}
            {household.members.map((item) => {
              const supervision = supervisionFor(household, item.id);
              const picked = drafts[item.id] ?? ["PRODUCT_ACCESS"];
              return (
                <Card key={item.id} className="br-account-stat">
                  <span className="br-kicker">
                    MEMBRO · {memberStateLabel(item.state).toUpperCase()}
                  </span>
                  {supervision ? (
                    <>
                      <span>{supervisionStateLabel(supervision.state)}</span>
                      <span className="br-muted">
                        {supervision.scopes.map(scopeLabel).join(" · ")}
                        {supervision.effectiveUntil
                          ? ` · até ${date(supervision.effectiveUntil)}`
                          : ""}
                      </span>
                    </>
                  ) : (
                    <span className="br-muted">
                      Sem acompanhamento autorizado.
                    </span>
                  )}
                  <div className="br-account-actions">
                    {supervisionScopes.map((scope) => (
                      <Chip
                        key={scope.value}
                        active={picked.includes(scope.value)}
                        disabled={busy || item.state !== "ACTIVE"}
                        onClick={() =>
                          actions.toggleScope(item.id, scope.value)
                        }
                      >
                        {scope.label}
                      </Chip>
                    ))}
                  </div>
                  <div className="br-account-actions">
                    <Button
                      disabled={
                        busy || item.state !== "ACTIVE" || picked.length === 0
                      }
                      onClick={() => actions.authorizeSupervision(item)}
                    >
                      Autorizar acompanhamento
                    </Button>
                    {supervision && (
                      <Button
                        variant="secondary"
                        disabled={busy || item.state !== "ACTIVE"}
                        onClick={() => actions.revokeSupervision(item)}
                      >
                        Revogar acompanhamento
                      </Button>
                    )}
                    <Button
                      variant="ghost"
                      disabled={busy || item.state !== "ACTIVE"}
                      onClick={() => actions.removeMember(item)}
                    >
                      Remover
                    </Button>
                  </div>
                </Card>
              );
            })}
          </Card>

          <Card className="br-account-panel">
            <h2>Convidar alguém</h2>
            <p className="br-muted">
              Peça à pessoa o código de convite gerado na tela dela.
            </p>
            <form
              onSubmit={(event) => {
                event.preventDefault();
                actions.invite();
              }}
            >
              <Input
                value={recipientCode}
                onChange={(event) =>
                  actions.setRecipientCode(event.target.value)
                }
                placeholder="Código do convidado"
                autoComplete="off"
                aria-label="Código do convidado"
              />
              <div className="br-account-actions">
                <Button
                  type="submit"
                  disabled={busy || freeSeats(household) === 0}
                >
                  Convidar
                </Button>
              </div>
            </form>
          </Card>

          <Card className="br-account-panel">
            <h2>Convites enviados</h2>
            {invitations.length === 0 && (
              <p className="br-muted">Nenhum convite enviado.</p>
            )}
            {invitations.map((invitation) => (
              <div key={invitation.id} className="br-account-actions">
                <span>
                  {invitationStateLabel(invitation.state)} · válido até{" "}
                  {dateTime(invitation.expiresAt)}
                </span>
                <Button
                  variant="ghost"
                  disabled={busy || invitation.state !== "PENDING"}
                  onClick={() => actions.cancelInvitation(invitation.id)}
                >
                  Cancelar convite
                </Button>
              </div>
            ))}
          </Card>
        </>
      )}

      {subscription?.premiumFamily && (
        <Card className="br-account-panel">
          <h2>Assinatura</h2>
          <p>
            {subscriptionStateLabel(subscription)}
            {subscription.effectiveUntil
              ? ` · válida até ${date(subscription.effectiveUntil)}`
              : ""}
          </p>
          {subscription.state === "ACTIVE" && (
            <div className="br-account-actions">
              <Button
                variant="ghost"
                onClick={actions.cancelSubscription}
                disabled={busy}
              >
                Cancelar assinatura
              </Button>
            </div>
          )}
        </Card>
      )}
    </section>
  );
}
