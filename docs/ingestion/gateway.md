# Gateway de APIs

O Compose executa Traefik como gateway em `127.0.0.1:18081`. O Nginx do host termina TLS e encaminha o domínio inteiro para essa porta; ele não precisa conhecer cada microserviço.

O gateway usa o provider de arquivo (`infrastructure/traefik/dynamic.yaml`). Isso
mantém o roteamento explícito e evita que nomes, labels ou mudanças de estado do
Docker alterem as rotas administrativas. Os serviços continuam acessíveis entre
si pela rede `bookrush`:

| Prefixo | Serviço | Regra |
|---|---|---|
| `/` | `frontend:8080` | fallback de menor prioridade |
| `/api` | `catalog-service:8080` | catálogo e assets |
| `/api/admin/books` e subrotas | `catalog-service:8080` | fila editorial do catálogo, histórico, inspeção de arquivos e aprovações |
| Demais rotas sob `/api/admin` | `admin-service:8100` | relatórios administrativos |
| `/api/v1/publisher` | `publisher-service:8099` | submissões de autores e decisões editoriais |
| `/ingestion` | `book-ingestion-service:8090` | prefixo removido antes do serviço |
| `/ingestion-docs/*` | `book-ingestion-service:8090` | prefixo preservado; corresponde ao `springdoc` do serviço |
| `/swagger-ui/*`, `/v3/api-docs` | `catalog-service:8080` | documentação do catálogo |
| `/api/v1/reader/feed`, `/recommendations`, `/library`, `/recent`, `/streak` | `reader-bff-service:8101` | composição do leitor |
| `/api/v1/reader/books/*`, `/api/v1/reader/recommendations/impressions/*`, `/api/v1/reader/sessions*` | `reader-bff-service:8101` | publicação, capítulos, recursos, impressões e sessões de leitura |
| `/api/v1/library/*`, `/api/v1/reader/plant` | `reader-state-service:8094` | compatibilidade legada, progresso e planta |

No host público do BookRush, o roteador `catalog-editorial` tem prioridade 145
e atende `/api/admin/books` mesmo quando a distribuição protegida está
desabilitada. O roteador de relatórios tem prioridade 135. Se **Review Queue**
mostrar **Fila indisponível**, confirme no Traefik que
`GET /api/admin/books/review` chegou ao catálogo. Na aba **Submissões de
autores**, a consulta é `GET /api/v1/publisher/review` e deve chegar ao
publicador. Valide as duas requisições com a sessão de um operador após o
deploy. Para obras de autores, use **Aprovar publicação** nessa aba.
Essa operação libera o EPUB para distribuição e ativa o livro; a aprovação
genérica do catálogo responde com conflito para essas obras. Se uma obra
antiga foi ativada pela fila genérica e a submissão ainda está em revisão,
aprove a submissão do autor para liberar o arquivo existente.

Ao adicionar um microserviço, publique apenas a porta interna na rede Docker e
acrescente uma rota e um serviço no provider de arquivo. Não publique a porta do
novo serviço no host. O socket Docker não é necessário; o dashboard do Traefik
permanece desativado.

Para instalar a entrada do host, execute `sudo bash infrastructure/nginx/install-bookrush-vhosts.sh`. O módulo `infrastructure/nginx/conf.d/bookrush-gateway.conf` aponta o `proxy_pass` para `http://127.0.0.1:18081`. O script faz backup, valida `nginx -t` e recarrega apenas após aprovação. O TLS continua sendo responsabilidade do Nginx externo.
