import type { ReactNode } from "react";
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
  requiredSupervisionScope,
  scopeLabel,
  supervisionFor,
  supervisionScopes,
  supervisionStatusText,
  type Household,
  type HouseholdInvitation,
  type MemberActivity,
  type SupervisedBook,
  type SupervisedComment,
  type SupervisedDay,
  type SupervisionScope,
  type ActivitySection,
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

type Member = Household["members"][number];

export type FamilyActions = {
  generateCode: () => void;
  copyCode: () => void;
  accept: (invitationId: string) => void;
  decline: (invitationId: string) => void;
  checkout: () => void;
  createFamily: () => void;
  removeMember: (member: Member) => void;
  toggleScope: (memberId: string, scope: SupervisionScope) => void;
  authorizeSupervision: (member: Member) => void;
  saveScopes: (member: Member) => void;
  revokeSupervision: (member: Member) => void;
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
  /** Scopes the holder picked for each member who is not yet supervised. */
  drafts: Record<string, SupervisionScope[]>;
  /** Supervised reading data for each member with an active supervision. */
  activity: Record<string, MemberActivity>;
  /** The session lacks the supervision scope while a minor's data depends on it. */
  reloginNeeded: boolean;
  onRelogin: () => void;
  actions: FamilyActions;
};

const dateTime = (value: string) => new Date(value).toLocaleString("pt-BR");
const date = (value: string) => new Date(value).toLocaleDateString("pt-BR");

/** The scopes the holder has picked for a member: the draft, else the current grant, else the required one. */
function pickedScopes(
  drafts: Record<string, SupervisionScope[]>,
  memberId: string,
  granted: SupervisionScope[] | undefined,
): SupervisionScope[] {
  const picked =
    drafts[memberId] ??
    (granted && granted.length > 0 ? granted : [requiredSupervisionScope]);
  return picked.includes(requiredSupervisionScope)
    ? picked
    : [requiredSupervisionScope, ...picked];
}

function ActivityList({
  title,
  description,
  section,
  children,
}: {
  title: string;
  description: string;
  section: ActivitySection<unknown> | undefined;
  children: (items: unknown[]) => ReactNode;
}) {
  return (
    <div>
      <h4>{title}</h4>
      <p className="br-muted">{description}</p>
      {!section && <p className="br-muted">Carregando…</p>}
      {section?.status === "error" && <Notice as="p">{section.message}</Notice>}
      {section?.status === "ok" && section.items.length === 0 && (
        <p className="br-muted">Nada registrado ainda.</p>
      )}
      {section?.status === "ok" &&
        section.items.length > 0 &&
        children(section.items)}
    </div>
  );
}

function SupervisedData({
  scopes,
  activity,
}: {
  scopes: SupervisionScope[];
  activity: MemberActivity | undefined;
}) {
  const titleOf = (bookId: string) =>
    activity?.titles[bookId] ?? "Livro sem título disponível";
  return (
    <div>
      {scopes.includes("BOOKS_ACCESSED") && (
        <ActivityList
          title="Livros acessados"
          description="Livros que ele abriu, do mais recente."
          section={activity?.books}
        >
          {(items) => (
            <ul>
              {(items as SupervisedBook[]).map((item, index) => (
                <li key={`${item.bookId}-${index}`}>
                  {titleOf(item.bookId)} · {dateTime(item.accessedAt)}
                </li>
              ))}
            </ul>
          )}
        </ActivityList>
      )}
      {scopes.includes("READING_ACTIVITY") && (
        <ActivityList
          title="Atividade de leitura"
          description="Tempo lido e sessões em cada dia."
          section={activity?.days}
        >
          {(items) => (
            <ul>
              {(items as SupervisedDay[]).map((item) => (
                <li key={item.date}>
                  {date(item.date)} · {item.minutes} min · {item.sessions}{" "}
                  {item.sessions === 1 ? "sessão" : "sessões"}
                </li>
              ))}
            </ul>
          )}
        </ActivityList>
      )}
      {scopes.includes("COMMENTS") && (
        <ActivityList
          title="Comentários"
          description="Comentários que ele publicou."
          section={activity?.comments}
        >
          {(items) => (
            <ul>
              {(items as SupervisedComment[]).map((item) => (
                <li key={item.id}>
                  <q>{item.body}</q>
                  <span className="br-muted">
                    {" "}
                    · {titleOf(item.bookId)} · {dateTime(item.createdAt)}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </ActivityList>
      )}
    </div>
  );
}

function sameScopes(
  left: SupervisionScope[],
  right: SupervisionScope[] | undefined,
): boolean {
  if (!right) return false;
  return (
    left.length === right.length && left.every((scope) => right.includes(scope))
  );
}

function MemberCard({
  member,
  supervision,
  picked,
  activity,
  busy,
  actions,
}: {
  member: Member;
  supervision: ReturnType<typeof supervisionFor>;
  picked: SupervisionScope[];
  activity: MemberActivity | undefined;
  busy: boolean;
  actions: FamilyActions;
}) {
  const active = member.state === "ACTIVE";
  const granted = supervision?.scopes ?? [];
  const isActive = supervision?.state === "ACTIVE";
  const hasGrant = Boolean(supervision?.state);
  const changed = !sameScopes(picked, supervision?.scopes);

  return (
    <div className="br-account-row">
      <span className="br-kicker">
        MEMBRO · {memberStateLabel(member.state).toUpperCase()}
      </span>

      {supervision?.minor === false && (
        <>
          <h3>Adulto</h3>
          <p className="br-muted">
            Adultos não precisam de acompanhamento. Ele usa o BookRush
            normalmente.
          </p>
        </>
      )}

      {supervision?.minor == null && (
        <>
          <h3>Idade não verificada</h3>
          <p className="br-muted">
            Não foi possível confirmar a idade agora. Não é possível autorizar
            acompanhamento até a verificação.
          </p>
        </>
      )}

      {supervision?.minor === true && (
        <>
          <h3>Menor de idade</h3>
          <p>{supervisionStatusText(supervision, date)}</p>
          {isActive && (
            <p className="br-muted">
              Você acompanha:{" "}
              {granted.map((scope) => scopeLabel(scope)).join(", ")}.
            </p>
          )}
          {isActive && !granted.includes(requiredSupervisionScope) && (
            <Notice as="p" role="alert">
              Sem acesso ao BookRush: o menor continua bloqueado. Marque Acesso
              ao BookRush e salve os acessos.
            </Notice>
          )}

          <fieldset disabled={busy || !active}>
            <legend>Acessos que você autoriza</legend>
            {supervisionScopes.map((scope) => {
              const required = scope.value === requiredSupervisionScope;
              return (
                <label key={scope.value} className="br-account-actions">
                  <input
                    type="checkbox"
                    checked={required || picked.includes(scope.value)}
                    disabled={required}
                    onChange={() => actions.toggleScope(member.id, scope.value)}
                  />
                  <span>
                    <strong>{scope.label}</strong>
                    <br />
                    <span className="br-muted">{scope.description}</span>
                  </span>
                </label>
              );
            })}
            <div className="br-account-actions">
              {isActive ? (
                <Button
                  disabled={busy || !active || !changed}
                  onClick={() => actions.saveScopes(member)}
                >
                  Salvar acessos
                </Button>
              ) : (
                <Button
                  disabled={busy || !active}
                  onClick={() => actions.authorizeSupervision(member)}
                >
                  Autorizar com estes acessos
                </Button>
              )}
            </div>
            {!active && (
              <p className="br-muted">
                Só é possível autorizar membros ativos.
              </p>
            )}
          </fieldset>

          {isActive && <SupervisedData scopes={granted} activity={activity} />}

          {hasGrant && (
            <div className="br-account-actions">
              <Button
                variant="ghost"
                disabled={busy}
                onClick={() => actions.revokeSupervision(member)}
              >
                Encerrar acompanhamento
              </Button>
            </div>
          )}
        </>
      )}

      <div className="br-account-actions">
        <Button
          variant="ghost"
          disabled={busy || !active}
          onClick={() => actions.removeMember(member)}
        >
          Remover da família
        </Button>
      </div>
    </div>
  );
}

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
  activity,
  reloginNeeded,
  onRelogin,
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
            ? "Gerencie os membros, os convites e o acompanhamento dos menores."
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
            {reloginNeeded && (
              <Notice as="p" role="alert">
                Sua sessão foi aberta antes da permissão de acompanhamento.
                Entre novamente para ver os dados do menor.{" "}
                <Button variant="secondary" onClick={onRelogin}>
                  Entrar novamente
                </Button>
              </Notice>
            )}
            {household.members.length === 0 && (
              <p className="br-muted">Nenhum membro ainda.</p>
            )}
            {household.members.map((item) => (
              <MemberCard
                key={item.id}
                member={item}
                supervision={supervisionFor(household, item.id)}
                picked={pickedScopes(
                  drafts,
                  item.id,
                  supervisionFor(household, item.id)?.scopes,
                )}
                activity={activity[item.id]}
                busy={busy}
                actions={actions}
              />
            ))}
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
