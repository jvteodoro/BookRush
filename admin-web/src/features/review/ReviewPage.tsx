import { Tabs } from "@bookrush/ui/Tabs";
import { Notice } from "@bookrush/ui/Notice";
import { SearchField } from "@bookrush/ui/SearchField";
import { PageHeader } from "@bookrush/ui/PageHeader";
import { Select } from "@bookrush/ui/Select";
import { Toolbar } from "@bookrush/ui/Toolbar";
import { Surface } from "@bookrush/ui/Surface";
import { Button } from "../../components/ui/Button";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { UseMutationResult } from "@tanstack/react-query";
import ePub from "epubjs";
import {
  ArrowDownAZ,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  Image,
  RotateCcw,
  ShieldCheck,
} from "lucide-react";
import { useDeferredValue, useEffect, useRef, useState } from "react";
import { services, ReviewAsset, ReviewBook } from "../../lib/services";

type ReviewActionInput = {
  kind: "book" | "asset";
  bookId: string;
  assetId?: string;
};
type ReviewAction = Pick<
  UseMutationResult<void, Error, ReviewActionInput>,
  "isPending" | "mutate"
>;
type RevokeAction = Pick<
  UseMutationResult<void, Error, string>,
  "isPending" | "mutate"
>;
type AssetPreviewState = { book: ReviewBook; asset: ReviewAsset };

function assetReady(asset: ReviewBook["assets"][number]) {
  return (
    asset.status === "ACTIVE" &&
    asset.versionStatus === "AVAILABLE" &&
    asset.availabilityStatus === "AVAILABLE"
  );
}

function formatDate(value?: string) {
  if (!value) return "data desconhecida";
  return new Intl.DateTimeFormat("pt-BR", {
    dateStyle: "short",
    timeStyle: "short",
  }).format(new Date(value));
}

export function ReviewPage() {
  const qc = useQueryClient();
  const [tab, setTab] = useState<"queue" | "publisher" | "history">("queue");
  const [page, setPage] = useState(0);
  const [query, setQuery] = useState("");
  const deferredQuery = useDeferredValue(query);
  const [sort, setSort] = useState("updatedAt");
  const [direction, setDirection] = useState<"asc" | "desc">("desc");
  const [expandedBookId, setExpandedBookId] = useState<string | null>(null);
  const [previewAsset, setPreviewAsset] = useState<AssetPreviewState | null>(
    null,
  );
  const books = useQuery({
    queryKey: ["review-books", page, deferredQuery, sort, direction],
    queryFn: () =>
      services.listReviewBooks(page, 25, deferredQuery, sort, direction),
    enabled: tab === "queue",
  });
  const history = useQuery({
    queryKey: ["approval-history", page],
    queryFn: () => services.listApprovalHistory(page),
    enabled: tab === "history",
  });
  const action = useMutation({
    mutationFn: ({
      kind,
      bookId,
      assetId,
    }: {
      kind: "book" | "asset";
      bookId: string;
      assetId?: string;
    }) =>
      kind === "book"
        ? services.approveBook(bookId)
        : services.approveAsset(bookId, assetId!),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["review-books"] });
      void qc.invalidateQueries({ queryKey: ["approval-history"] });
    },
  });
  const revoke = useMutation({
    mutationFn: services.revokeBookApproval,
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["approval-history"] });
      void qc.invalidateQueries({ queryKey: ["review-books"] });
    },
  });
  function openAsset(book: ReviewBook, asset: ReviewAsset) {
    setPreviewAsset({ book, asset });
  }
  const error = action.error ?? revoke.error;
  return (
    <section>
      <PageHeader className="">
        <div>
          <span className="eyebrow">CONTENT GOVERNANCE</span>
          <h1>Review Queue</h1>
          <p>
            Inspecione os arquivos antes de aprovar livros e thumbnails. Toda
            decisão fica registrada e uma aprovação pode ser revogada.
          </p>
        </div>
        {tab !== "publisher" && (
          <span className="sessionbadge">
            {tab === "queue"
              ? `${books.data?.totalItems ?? 0} aguardando`
              : `${history.data?.totalItems ?? 0} decisões`}
          </span>
        )}
      </PageHeader>
      <Tabs
        className="review-tabs"
        role="tablist"
        aria-label="Revisão editorial"
      >
        <Button
          variant="ghost"
          className={tab === "queue" ? "active" : ""}
          onClick={() => {
            setTab("queue");
            setPage(0);
          }}
        >
          Fila de revisão
        </Button>
        <Button
          variant="ghost"
          className={tab === "publisher" ? "active" : ""}
          onClick={() => setTab("publisher")}
        >
          Submissões de autores
        </Button>
        <Button
          variant="ghost"
          className={tab === "history" ? "active" : ""}
          onClick={() => {
            setTab("history");
            setPage(0);
          }}
        >
          Histórico de aprovações
        </Button>
      </Tabs>
      {error && (
        <Notice as="div" className="error-box" role="alert">
          {error instanceof Error ? error.message : "A operação foi rejeitada."}
        </Notice>
      )}
      {tab === "publisher" ? (
        <PublisherReviewQueue />
      ) : tab === "queue" ? (
        <>
          <div className="review-controls" aria-label="Controles da fila">
            <SearchField
              value={query}
              placeholder="Pesquisar por título, idioma ou descrição"
              onChange={(event) => {
                setQuery(event.target.value);
                setPage(0);
              }}
            />
            <label className="review-select">
              <ArrowDownAZ size={17} aria-hidden="true" />
              <span className="sr-only">Ordenar por</span>
              <Select
                value={sort}
                onChange={(event) => {
                  setSort(event.target.value);
                  setPage(0);
                }}
              >
                <option value="updatedAt">Mais recentes</option>
                <option value="title">Título</option>
                <option value="language">Idioma</option>
                <option value="year">Ano de publicação</option>
              </Select>
            </label>
            <Button
              variant="ghost"
              className="review-sort-direction"
              type="button"
              onClick={() => {
                setDirection((value) => (value === "asc" ? "desc" : "asc"));
                setPage(0);
              }}
              aria-label={
                direction === "asc" ? "Ordem crescente" : "Ordem decrescente"
              }
            >
              {direction === "asc" ? "A → Z" : "Z → A"}
            </Button>
          </div>
          <QueueContent
            books={books.data?.items ?? []}
            loading={books.isLoading}
            error={books.error}
            action={action}
            openAsset={openAsset}
            expandedBookId={expandedBookId}
            toggleBook={(bookId) =>
              setExpandedBookId((current) =>
                current === bookId ? null : bookId,
              )
            }
          />
        </>
      ) : (
        <HistoryContent
          history={history.data?.items ?? []}
          loading={history.isLoading}
          error={history.error}
          revoke={revoke}
        />
      )}
      {tab !== "publisher" && (
        <Toolbar className="">
          <Button
            variant="ghost"
            disabled={page === 0}
            onClick={() => setPage((current) => current - 1)}
          >
            Página anterior
          </Button>
          <Button
            variant="ghost"
            disabled={
              (tab === "queue" ? books.data?.last : history.data?.last) ?? true
            }
            onClick={() => setPage((current) => current + 1)}
          >
            Próxima página
          </Button>
        </Toolbar>
      )}
      {previewAsset && (
        <AssetPreview
          preview={previewAsset}
          onClose={() => setPreviewAsset(null)}
        />
      )}
    </section>
  );
}

function PublisherReviewQueue() {
  const queryClient = useQueryClient();
  const submissions = useQuery({
    queryKey: ["publisher-reviews"],
    queryFn: services.listPublisherReviews,
  });
  const approval = useMutation({
    mutationFn: services.approvePublisherSubmission,
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["publisher-reviews"] }),
        queryClient.invalidateQueries({ queryKey: ["review-books"] }),
        queryClient.invalidateQueries({ queryKey: ["approval-history"] }),
      ]);
    },
  });

  if (submissions.isLoading) return <p>Buscando submissões de autores…</p>;
  if (submissions.error) {
    return <Notice role="alert">{submissions.error.message}</Notice>;
  }
  if (!submissions.data?.length)
    return <p>Nenhuma submissão aguardando revisão.</p>;

  return (
    <>
      {approval.error && <Notice role="alert">{approval.error.message}</Notice>}
      {submissions.data.map((submission) => (
        <Surface
          as="article"
          className="review-book"
          key={submission.submission_id}
        >
          <h2>{submission.title}</h2>
          <p>{formatDate(submission.created_at)}</p>
          {submission.catalog_linked ? (
            <Button
              variant="ghost"
              disabled={approval.isPending}
              onClick={() => approval.mutate(submission.submission_id)}
            >
              Aprovar submissão
            </Button>
          ) : (
            <p>Aguardando vínculo com o catálogo.</p>
          )}
        </Surface>
      ))}
    </>
  );
}

function QueueContent({
  books,
  loading,
  error,
  action,
  openAsset,
  expandedBookId,
  toggleBook,
}: {
  books: ReviewBook[];
  loading: boolean;
  error: unknown;
  action: ReviewAction;
  openAsset: (book: ReviewBook, asset: ReviewAsset) => void;
  expandedBookId: string | null;
  toggleBook: (bookId: string) => void;
}) {
  if (loading)
    return (
      <Surface as="section" className="panel">
        <h2>Carregando fila</h2>
        <p>Buscando livros e assets aguardando revisão…</p>
      </Surface>
    );
  if (error)
    return (
      <Surface as="section" className="panel">
        <h2>Fila indisponível</h2>
        <p>
          {error instanceof Error
            ? error.message
            : "Não foi possível carregar a fila de revisão."}
        </p>
      </Surface>
    );
  if (books.length === 0)
    return (
      <Surface as="div" className="panel">
        <h2>Nenhum item aguardando revisão</h2>
        <p>Novas importações com status REVIEW_REQUIRED aparecerão aqui.</p>
      </Surface>
    );
  return (
    <div className="review-list">
      {books.map((book) => (
        <article
          className={`review-card ${expandedBookId === book.id ? "expanded" : ""}`}
          key={book.id}
        >
          <div className="review-card-head">
            <Button
              variant="ghost"
              className="review-card-summary"
              type="button"
              aria-expanded={expandedBookId === book.id}
              onClick={() => toggleBook(book.id)}
            >
              <div>
                <span className="source">GUTENBERG / REVIEW_REQUIRED</span>
                <h2>
                  {book.canonicalTitle ??
                    book.originalTitle ??
                    "Obra sem título"}
                </h2>
                <p>
                  {book.originalTitle &&
                  book.originalTitle !== book.canonicalTitle
                    ? book.originalTitle
                    : ""}{" "}
                  {book.originalLanguage
                    ? `· ${book.originalLanguage.toUpperCase()}`
                    : ""}{" "}
                  {book.firstPublicationYear
                    ? `· ${book.firstPublicationYear}`
                    : ""}
                </p>
              </div>
              {expandedBookId === book.id ? (
                <ChevronUp size={20} />
              ) : (
                <ChevronDown size={20} />
              )}
            </Button>
            <div className="review-card-actions">
              <Button
                variant="primary"
                className="primary-action"
                disabled={action.isPending}
                onClick={() => action.mutate({ kind: "book", bookId: book.id })}
              >
                <ShieldCheck size={16} />
                Aprovar livro
              </Button>
            </div>
          </div>
          {expandedBookId === book.id && (
            <>
              {book.description && (
                <p className="review-description">{book.description}</p>
              )}
              <div className="review-assets">
                <strong>Assets associados</strong>
                {book.assets.length === 0 ? (
                  <p>Nenhum asset encontrado.</p>
                ) : (
                  book.assets.map((asset) => (
                    <div className="review-asset" key={asset.id}>
                      <div>
                        <Image size={17} />
                        <span>
                          <b>
                            {asset.assetType} · {asset.assetRole}
                          </b>
                          <small>
                            {asset.contentType ?? "tipo desconhecido"} ·{" "}
                            {asset.sizeBytes
                              ? `${Math.round(asset.sizeBytes / 1024)} KB`
                              : "tamanho desconhecido"}{" "}
                            · {asset.versionStatus ?? "sem versão"}
                          </small>
                        </span>
                      </div>
                      <div className="review-asset-actions">
                        {asset.versionId && (
                          <Button
                            variant="secondary"
                            className="secondary-action"
                            onClick={() => openAsset(book, asset)}
                          >
                            <ExternalLink size={15} />
                            Abrir para revisão
                          </Button>
                        )}
                        {assetReady(asset) ? (
                          <span className="review-approved">
                            <CheckCircle2 size={16} />
                            Aprovado
                          </span>
                        ) : (
                          <Button
                            variant="secondary"
                            className="secondary-action"
                            disabled={action.isPending}
                            onClick={() =>
                              action.mutate({
                                kind: "asset",
                                bookId: book.id,
                                assetId: asset.id,
                              })
                            }
                          >
                            <CheckCircle2 size={16} />
                            Aprovar asset
                          </Button>
                        )}
                      </div>
                    </div>
                  ))
                )}
              </div>
            </>
          )}
        </article>
      ))}
    </div>
  );
}

function AssetPreview({
  preview,
  onClose,
}: {
  preview: AssetPreviewState;
  onClose: () => void;
}) {
  const link = useQuery({
    queryKey: ["review-asset-preview", preview.book.id, preview.asset.id],
    queryFn: () =>
      services.getAssetDownloadUrl(preview.book.id, preview.asset.id),
  });
  const type = (
    preview.asset.assetType ||
    preview.asset.contentType ||
    ""
  ).toUpperCase();
  const contentType = (preview.asset.contentType ?? "").toLowerCase();
  const textAsset =
    type === "TXT" ||
    type === "JSON" ||
    contentType.startsWith("text/") ||
    contentType.includes("json");
  const imageAsset =
    type === "THUMBNAIL" ||
    type === "COVER" ||
    contentType.startsWith("image/");
  const epubAsset = type === "EPUB" || contentType.includes("epub");
  return (
    <div
      className="asset-preview-backdrop"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <section
        className="asset-preview"
        role="dialog"
        aria-modal="true"
        aria-labelledby="asset-preview-title"
      >
        <header className="asset-preview-head">
          <div>
            <span className="source">VISUALIZAÇÃO DE ASSET</span>
            <h2 id="asset-preview-title">
              {preview.book.canonicalTitle ??
                preview.book.originalTitle ??
                "Obra sem título"}
            </h2>
            <p>
              {preview.asset.assetType} ·{" "}
              {preview.asset.contentType ?? "tipo desconhecido"}
            </p>
          </div>
          <Button
            variant="secondary"
            className="secondary-action"
            onClick={onClose}
          >
            Fechar
          </Button>
        </header>
        {link.isLoading && (
          <div className="asset-preview-state">Preparando visualização…</div>
        )}
        {link.isError && (
          <div className="asset-preview-state error-text">
            {link.error instanceof Error
              ? link.error.message
              : "Não foi possível abrir este asset."}
          </div>
        )}
        {link.data && imageAsset && (
          <div className="asset-preview-image">
            <img
              src={link.data.url}
              alt={`Pré-visualização de ${preview.asset.assetType}`}
            />
          </div>
        )}
        {link.data && textAsset && (
          <TextAsset
            url={link.data.url}
            json={type === "JSON" || contentType.includes("json")}
          />
        )}
        {link.data && epubAsset && <EpubAsset url={link.data.url} />}
        {link.data && !imageAsset && !textAsset && !epubAsset && (
          <div className="asset-preview-state">
            Formato não suportado para leitura integrada.{" "}
            <a href={link.data.url} target="_blank" rel="noreferrer">
              Abrir o arquivo
            </a>
          </div>
        )}
      </section>
    </div>
  );
}

function TextAsset({ url, json }: { url: string; json: boolean }) {
  const text = useQuery({
    queryKey: ["review-asset-text", url],
    queryFn: async () => {
      const response = await fetch(url);
      if (!response.ok)
        throw new Error(`Download do asset falhou (HTTP ${response.status}).`);
      return response.text();
    },
  });
  let content = text.data;
  if (content && json) {
    try {
      content = JSON.stringify(JSON.parse(content), null, 2);
    } catch {
      /* show malformed JSON as received */
    }
  }
  return text.isLoading ? (
    <div className="asset-preview-state">Carregando conteúdo…</div>
  ) : text.isError ? (
    <div className="asset-preview-state error-text">
      {text.error instanceof Error
        ? text.error.message
        : "Não foi possível carregar o texto."}
    </div>
  ) : (
    <pre className="asset-preview-text">{content}</pre>
  );
}

function EpubAsset({ url }: { url: string }) {
  const container = useRef<HTMLDivElement>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!container.current) return;
    const book = ePub(url);
    const rendition = book.renderTo(container.current, {
      width: "100%",
      height: "100%",
    });
    void rendition
      .display()
      .catch(() =>
        setError(
          "Não foi possível renderizar este EPUB. Verifique se o arquivo está íntegro e se o storage permite leitura pelo admin-web.",
        ),
      );
    return () => {
      rendition.destroy();
      book.destroy();
    };
  }, [url]);
  return error ? (
    <div className="asset-preview-state error-text">{error}</div>
  ) : (
    <div className="asset-preview-epub" ref={container} />
  );
}

function HistoryContent({
  history,
  loading,
  error,
  revoke,
}: {
  history: Array<{
    id: string;
    bookId: string;
    canonicalTitle?: string;
    originalTitle?: string;
    action: string;
    previousStatus: string;
    newStatus: string;
    actorSubject: string;
    createdAt: string;
    currentStatus: string;
  }>;
  loading: boolean;
  error: unknown;
  revoke: RevokeAction;
}) {
  if (loading)
    return (
      <Surface as="section" className="panel">
        <h2>Carregando histórico</h2>
        <p>Buscando decisões editoriais…</p>
      </Surface>
    );
  if (error)
    return (
      <Surface as="section" className="panel">
        <h2>Histórico indisponível</h2>
        <p>
          {error instanceof Error
            ? error.message
            : "Não foi possível carregar o histórico."}
        </p>
      </Surface>
    );
  if (history.length === 0)
    return (
      <Surface as="div" className="panel">
        <h2>Nenhuma decisão registrada</h2>
        <p>Aprovações e revogações aparecerão aqui.</p>
      </Surface>
    );
  return (
    <div className="review-history">
      {history.map((item) => (
        <article className="history-row" key={item.id}>
          <div>
            <span className={`history-action ${item.action.toLowerCase()}`}>
              {item.action === "APPROVED" ? "Aprovado" : "Revogado"}
            </span>
            <h2>
              {item.canonicalTitle ?? item.originalTitle ?? "Obra sem título"}
            </h2>
            <p>
              {formatDate(item.createdAt)} · {item.actorSubject} ·{" "}
              {item.previousStatus} → {item.newStatus}
            </p>
          </div>
          {item.action === "APPROVED" && item.currentStatus === "ACTIVE" && (
            <Button
              variant="secondary"
              className="secondary-action"
              disabled={revoke.isPending}
              onClick={() => revoke.mutate(item.bookId)}
            >
              <RotateCcw size={15} />
              Revogar aprovação
            </Button>
          )}
        </article>
      ))}
    </div>
  );
}
