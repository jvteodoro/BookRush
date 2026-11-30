# Envio de livros próprios

O menu Publicador do leitor abre `/admin/author` com a ação **Publicar e
acompanhar meus livros**. A API de autoria exige identidade do realm produto; a revisão editorial usa
uma sessão distinta do realm de plataforma. O vínculo de dono usa issuer e subject.

O publicador salva um título de até 300 caracteres, retoma o rascunho se necessário,
seleciona EPUB/PDF e envia o arquivo ao staging privado. A interface calcula
SHA-256, normaliza o MIME mesmo quando o navegador não o informa e só libera o
envio à revisão após a finalização. O bearer humano acompanha as chamadas da API,
mas nunca o PUT ao storage. As mensagens distinguem sessão expirada, falta de
permissão, arquivo inválido e falhas temporárias. Arquivo vazio é rejeitado.

A API valida dono e membership ativa. Uma falha de ingestão restaura o rascunho
para UPLOADED quando o callback ainda não confirmou avanço; o dono pode tentar
novamente. Envios repetidos de uma submissão já em processamento não disparam
outra ingestão. Após o sucesso, o livro entra na fila editorial PENDING. A conta
acompanha PROCESSING; a fila editorial permite ao operador aprovar e ativar o
catálogo. O envio não equivale a publicação automática.

As rotas e os requisitos de storage estão em
[API do publicador](https://github.com/jvteodoro/BookRush/blob/main/services/publisher-service/docs/api.md). O exemplo e o override Jenkins habilitam
`PUBLISHER_STORAGE_ENABLED=true`; o fluxo requer credenciais,
URL pública de PUT, CORS da origem real e integração interna com ingestion.
A migration V18 do catálogo aceita a identidade da submissão.

A validação cobre build/lint e testes das interfaces, Chromium com upload e
submissão falhando e sendo repetidos, SHA-256 e isolamento de bearer; Java cobre
as regras do fluxo e PostgreSQL 16 descartável cobre finalização, isolamento de
dono, retry e fila de revisão. A integração completa também usa os três serviços
e o SeaweedFS reais; o emissor JWT é uma fixture local. Deploy, sessão real, configuração S3/CORS e
smoke pelo gateway precisam ser confirmados no ambiente de destino antes de
considerar o fluxo validado em produção.

## Publicação aprovada e implantação da revisão

A declaração de distribuição é registrada pelo dono antes da revisão. A área de
publicador mostra a fila editorial para operadores; uma conta comum não pode
aprovar. Ao aprovar, publisher chama ingestion com a credencial interna e o
catálogo confirma a identidade canônica da submissão ADMIN_UPLOAD. Só então
copia o SOURCE privado para um asset PUBLIC, registra a decisão de distribuição,
aprova o asset e ativa o livro. Repetir a aprovação preserva o arquivo e os IDs.
A retirada pelo dono inativa o asset público e revoga a aprovação do livro;
o SOURCE é preservado. URLs assinadas já emitidas continuam válidas até expirar.

A migration V18 do catálogo adiciona PUBLISHER_SUBMISSION, antes rejeitado pelas
constraints e pelo enum JPA. O teste aplica V1–V17, preserva um livro existente,
aplica V18 e verifica idempotência e validação do UUID da submissão.

O Jenkins agora constrói, testa, publica e implanta PUBLISHER_IMAGE com a mesma
revisão dos demais serviços. O deploy inclui publisher em preflight, rollback e
diagnóstico e deriva a imagem quando uma definição antiga não fornece a variável.
Um arquivo privado temporário prepara a mesma credencial para publisher e
ingestion (respeita a credencial configurada, ou gera uma nova), sem alterar o
.env protegido nem imprimir segredos. O storage é ativado por padrão nesse
override; uma configuração explícita false permanece respeitada.

`bash scripts/test-publishing-e2e.sh` usa PostgreSQL, SeaweedFS autenticado e os
três serviços reais em rede e volumes descartáveis, sem portas do host ou dados
reais. Apenas o emissor JWT é uma fixture local. Verifica migração fresh/upgrade,
CORS do PUT, assinatura, checksum, isolamento, revisão, download público dos bytes
originais e retirada. A pipeline passa suas imagens versionadas ao teste.

O job mantém uma definição SCM confiável fixada pela configuração operacional;
BRANCH escolhe o checkout construído. A configuração atual da demonstração usa
feature/premium-family. Após o merge, o reconciliador de publicação pode fixar o
Jenkinsfile em main, preservando histórico e parâmetros. Um push não altera
a configuração persistida de um job. Nenhum volume ou usuário deve ser removido.

A imagem administrativa também executa os três fluxos Chromium de publicação
(upload e retry, estatísticas, aprovação editorial e retirada) durante o build.
O navegador existe apenas no estágio de validação; o runtime continua Nginx.
O callback de ingestão aceita ausência de `ingestionJobId`, como ocorre no
processamento síncrono do upload, sem impedir o vínculo ao catálogo.

## Compatibilidade com a identidade atual

A autoria exige issuer do produto, client permitido e ownership por issuer/subject;
a revisão exige issuer editorial e grupo operators/platform-admins. Sessões
editoriais não podem criar rascunhos nem afirmar direitos como autores. A API aceita
os dois emissores confiáveis, com audience e JWKS próprios, sem equivalência por
email ou subject isolado. A declaração DISTRIBUTION/GLOBAL exige claimsOwnRights.
A interface de autoria precisa usar a sessão produto; uma sessão da console
editorial recebe 403 nas operações de autoria conforme essa fronteira.

## Entrada correta de autor

`/admin/author` é uma entrada independente da SPA, com sessão do realm produto
bookrush e client bookrush-web, sem sidebar ou chamadas administrativas. A sessão
SSO do leitor pode ser reutilizada; tokens nunca são transportados na URL. A
navegação é uma carga completa, separando token e cache da sessão editorial.
O autor vê **Publicar um livro**, salva o rascunho, escolhe EPUB/PDF e envia para
revisão. Falha da lista não oculta o formulário; 401 e 403 têm mensagens próprias.

`/admin/publisher` usa a sessão editorial e oferece **Publicar um livro** para
abrir a entrada de autor no host público canônico, além da fila de revisão.
Não consulta a lista pessoal com o token editorial. Essa chamada era recusada
com 403 e o formulário ficava condicionado ao sucesso dessa lista, causando a
tela vazia com apenas “Tentar novamente”. Não se concede autoria à conta admin.
O backend mantém ownership por issuer/subject e clients de autor permitidos.
