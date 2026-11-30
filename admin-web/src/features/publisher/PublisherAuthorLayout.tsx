import { Outlet } from "react-router-dom";
import { AppHeader } from "@bookrush/ui/AppHeader";
import { ThemeToggle } from "@bookrush/ui/ThemeToggle";
import { Button } from "../../components/ui/Button";
import { useAuth } from "../../auth/useAuth";
import { config } from "../../lib/config";
import "./publisher-statistics.css";

export function PublisherAuthorLayout() {
  const auth = useAuth();
  return (
    <div className="publisher-author-layout">
      <AppHeader
        title="Área do autor"
        actions={
          <>
            <ThemeToggle />
            <Button variant="ghost" onClick={auth.logout}>
              Sair
            </Button>
          </>
        }
      />
      <main className="publisher-author-content">
        <p>
          <a href={config.publicAppUrl}>Voltar ao BookRush</a> · {auth.username}
        </p>
        <Outlet />
      </main>
    </div>
  );
}
