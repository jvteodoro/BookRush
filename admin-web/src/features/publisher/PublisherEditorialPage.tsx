import { PageHeader } from "@bookrush/ui/PageHeader";
import { Button } from "../../components/ui/Button";
import { config } from "../../lib/config";
import { authorPortalUrl } from "./publisherEntry";
import { PublisherReviewQueue } from "./PublisherReviewQueue";

export function PublisherEditorialPage() {
  return (
    <section className="publisher-statistics">
      <PageHeader>
        <div>
          <p>PUBLICADOR</p>
          <h1>Publicações</h1>
          <p>
            Envie seu livro pela área do autor ou acompanhe a revisão editorial.
          </p>
        </div>
      </PageHeader>
      <section className="panel" aria-label="Enviar um livro próprio">
        <h2>Quer publicar um livro?</h2>
        <p>
          A área do autor usa sua conta de leitor. Nela você salva rascunhos,
          envia EPUB ou PDF e acompanha suas publicações.
        </p>
        <Button
          onClick={() =>
            window.location.assign(authorPortalUrl(config.publicAppUrl))
          }
        >
          Publicar um livro
        </Button>
      </section>
      <PublisherReviewQueue books={[]} />
    </section>
  );
}
