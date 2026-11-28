# blog-ia-nodejs

API de blog em Node.js e TypeScript. Um agente de LLM (Mastra, modelo `openai/gpt-4o-mini`) redige o post a partir de uma ideia. O rascunho fica no PostgreSQL e só entra na listagem pública depois de aprovado.

Não há framework HTTP nem etapa de compilação para JavaScript. O Node 24 executa os arquivos `.ts` direto, com _type stripping_. O projeto é ESM (`"type": "module"`).

## Requisitos

- Node.js `>= 24` (o arquivo `.nvmrc` fixa a versão `24`)
- npm
- Docker e Docker Compose (Postgres local e imagem de produção)
- Chave da OpenAI (`OPENAI_API_KEY`) para gerar rascunhos

## Setup local

```bash
npm install
npm run local:setup
```

`local:setup` faz três coisas:

1. copia `.env.example` para `.env.local` (`env:setup`);
2. sobe o Postgres 16 com `docker compose up -d` (`infra:up`);
3. aplica as migrations com o postgrator (`db:migrate`).

Preencha `API_KEY` e `OPENAI_API_KEY` em `.env.local` antes de subir a API. O `DATABASE_URL` do exemplo já aponta para o Postgres do Compose:

```text
postgresql://blog:blog@localhost:5432/blog
```

Suba a API em modo watch:

```bash
npm run dev
```

O processo carrega `.env.local` e escuta a porta de `API_PORT` (padrão `8080`). O log mostra `http://localhost:8080`.

Para derrubar só o banco:

```bash
npm run infra:down
```

O volume `postgres_data` permanece. `docker compose down -v` apaga os dados.

## Variáveis de ambiente

| Variável         | Uso                                                                                                                                           |
| ---------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| `API_PORT`       | Porta HTTP. Local: `8080`. Na imagem, o padrão também é `8080`.                                                                               |
| `API_HOST`       | Host impresso no log de subida. Local: `localhost`. Na imagem: `0.0.0.0`. O `listen` usa só a porta e aceita conexões em todas as interfaces. |
| `API_PROTOCOL`   | Esquema impresso no log (`http`).                                                                                                             |
| `API_KEY`        | Segredo exigido em `GET /posts?include=all`, no header `Authorization: Bearer <API_KEY>`. A comparação é em tempo constante.                  |
| `OPENAI_API_KEY` | Credencial lida pelo Mastra para chamar `openai/gpt-4o-mini`.                                                                                 |
| `DATABASE_URL`   | Connection string do PostgreSQL, usada pelo pool `pg` e pelas migrations.                                                                     |

Arquivos `.env` e `.env.*` ficam fora do Git, exceto `.env.example`.

## Ciclo de vida do post

O estado mora em timestamps anuláveis da tabela `posts`:

| Coluna         | Significado                                                  |
| -------------- | ------------------------------------------------------------ |
| `created_at`   | Criação do rascunho. Sempre preenchido.                      |
| `published_at` | Momento em que o post passou a poder aparecer em público.    |
| `approved_at`  | Aprovação. Preenchido junto com `published_at`.              |
| `rejected_at`  | Rejeição. Enquanto estiver preenchido, o post não é público. |

Um post é público quando as três condições valem ao mesmo tempo:

- `published_at <= NOW()`
- `approved_at IS NOT NULL`
- `rejected_at IS NULL`

Fluxo:

1. `POST /posts/draft` pede o texto ao agente, gera um `id` com nanoid e grava o rascunho com `published_at`, `approved_at` e `rejected_at` nulos.
2. `PATCH /posts/:id/approve` grava o mesmo instante em `approved_at` e `published_at` e zera `rejected_at`.
3. `DELETE /posts/:id/reject` grava `rejected_at` e zera `published_at` e `approved_at`.

O agente escreve no idioma da ideia. O `title` é um título curto. O `content` é o corpo inteiro em Markdown (introdução, seções e conclusão). Ele não deve inventar fontes, dados ou citações que a ideia não traga.

Formato de um post na resposta:

```json
{
  "id": "V1StGXR8_Z5jdHi6B-myT",
  "title": "Título",
  "content": "# Título\n\nCorpo em Markdown.",
  "created_at": "2026-11-28T13:00:00.000Z",
  "published_at": null,
  "approved_at": null,
  "rejected_at": null
}
```

Sucesso vem em `{ "data": ... }`. Erro vem em `{ "message": "..." }`.

## Endpoints

Base local: `http://localhost:8080`.

### `GET /posts`

Lista só os posts públicos, do mais recente para o mais antigo.

```bash
curl http://localhost:8080/posts
```

`200`

```json
{ "data": [] }
```

`500` `{ "message": "Failed to list posts" }`

### `GET /posts?include=all`

Lista todos os posts, inclusive rascunhos e rejeitados. Exige a API key.

```bash
curl http://localhost:8080/posts?include=all \
  -H "Authorization: Bearer $API_KEY"
```

`200` `{ "data": [ ... ] }`

`403` `{ "message": "Forbidden" }` quando o header falta, não é `Bearer`, ou o token não confere com `API_KEY`.

`500` `{ "message": "Failed to list posts" }`

### `GET /posts/:id`

Devolve um post público. Rascunho, rejeitado ou id inexistente responde `200` com `"data": null`.

```bash
curl http://localhost:8080/posts/V1StGXR8_Z5jdHi6B-myT
```

`200` `{ "data": { ... } }` ou `{ "data": null }`

`500` `{ "message": "Failed to list posts" }`

### `POST /posts/draft`

Gera um post com o agente e persiste o rascunho. Esta rota chama a OpenAI.

```bash
curl -X POST http://localhost:8080/posts/draft \
  -H "Content-Type: application/json" \
  -d '{"idea":"Como o Node 24 executa TypeScript sem bundler"}'
```

`201` `{ "data": { ...rascunho } }`

`400` `{ "message": "idea is required" }` quando `idea` não é uma string ou está vazia.

`500` `{ "message": "Failed to create post" }` em JSON inválido, falha do modelo ou falha ao gravar.

### `PATCH /posts/:id/approve`

Aprova e publica o post.

```bash
curl -X PATCH http://localhost:8080/posts/V1StGXR8_Z5jdHi6B-myT/approve
```

`200` `{ "data": { ... } }` com `approved_at` e `published_at` preenchidos e `rejected_at` nulo.

`404` `{ "message": "Post not found" }`

`500` `{ "message": "Failed to approve post" }`

### `DELETE /posts/:id/reject`

Rejeita o post e tira ele do ar.

```bash
curl -X DELETE http://localhost:8080/posts/V1StGXR8_Z5jdHi6B-myT/reject
```

`200` `{ "data": { ... } }` com `rejected_at` preenchido e `published_at` / `approved_at` nulos.

`404` `{ "message": "Post not found" }`

`500` `{ "message": "Failed to reject post" }`

Rota inexistente: `404` `{ "message": "Not Found" }`.

A API key protege apenas `GET /posts?include=all`. Criar rascunho, aprovar e rejeitar não checam `Authorization`.

## Banco e migrations

As migrations ficam em `db/migrations/`, no padrão do postgrator: `NNN.do.<nome>.sql` e `NNN.undo.<nome>.sql`. A configuração em `.postgratorrc.js` lê host, porta, banco, usuário e senha de `DATABASE_URL`.

```bash
npm run db:migrate          # aplica o que falta
npm run db:migrate:undo     # desfaz tudo (versão 0)
npm run db:migrate:to -- 1  # vai até a versão indicada
```

Os três comandos carregam `.env.local`.

A migration `001` cria `posts` (`id`, `title`, `content`, `created_at`, `published_at`, `approved_at`, `rejected_at`).

## Testes, lint e formato

```bash
npm test                 # unitário + integração, sem Docker
npm run test:unit        # funções, SQL falso e roteador
npm run test:integration # rotas HTTP com banco e gerador falsos
npm run test:e2e         # supertest contra o Postgres; exige infra:up e db:migrate
npm run lint             # oxlint
npm run lint:fix
npm run fmt              # oxfmt
npm run fmt:check
npx tsc                  # checagem de tipos, sem emitir arquivo
```

Um arquivo: `node --test src/db/posts.test.ts`. Um teste: acrescente `--test-name-pattern="<regex>"`.

Os testes de banco usam um `Queryable` falso e não precisam de Postgres. A integração sobe o app numa porta efêmera com banco e gerador injetados. O E2E usa supertest, o Postgres de `.env.local` e um gerador fixo. O LLM não é chamado nos testes. Cada caso de E2E apaga só o post que criou.

O lefthook, instalado no `npm install` via `prepare`, roda oxfmt e oxlint no pre-commit e o commitlint (Conventional Commits) no commit-msg. O assunto dos commits do repositório está em português, no formato `feat: <descrição>`.

## Build

Não existe `tsc` de emissão nem pasta `dist/`. O build produz a imagem Docker:

```bash
npm run build
```

Isso equivale a:

```bash
docker build -t blog-ia-nodejs:1.0.0 -t blog-ia-nodejs:latest .
```

A imagem usa `node:24-bookworm-slim` em dois estágios: instala dependências de produção (`npm ci --omit=dev`) e copia `src/`, `db/`, `package.json` e `.postgratorrc.js`. O processo roda como usuário `node`. A porta exposta é `8080`. O comando padrão é `node src/index.ts`.

Variáveis já definidas na imagem: `NODE_ENV=production`, `API_PORT=8080`, `API_HOST=0.0.0.0`, `API_PROTOCOL=http`.

## Publicação em produção

A imagem não inclui `.env`. Passe `DATABASE_URL`, `OPENAI_API_KEY` e `API_KEY` no runtime. Rode as migrations uma vez, contra o Postgres de produção, antes de receber tráfego. O `postgrator-cli` entra na imagem porque é dependência de produção.

```bash
docker run --rm \
  -e DATABASE_URL="postgresql://usuario:senha@host:5432/blog" \
  blog-ia-nodejs:1.0.0 \
  node ./node_modules/postgrator-cli/index.js
```

Suba a API publicando a porta `8080`:

```bash
docker run -d --name blog-ia-nodejs \
  -p 8080:8080 \
  -e DATABASE_URL="postgresql://usuario:senha@host:5432/blog" \
  -e OPENAI_API_KEY="sk-..." \
  -e API_KEY="um-segredo-longo" \
  --restart unless-stopped \
  blog-ia-nodejs:1.0.0
```

`API_PORT`, `API_HOST` e `API_PROTOCOL` só precisam ser redefinidos se a porta ou o texto do log mudarem. Se mudar `API_PORT`, publique o mesmo número no `-p`.

O Postgres de produção fica fora desta imagem. O `docker-compose.yml` da raiz é só o banco local de desenvolvimento.

Para desfazer as migrations no mesmo ambiente, troque o comando do container pontual por `node ./node_modules/postgrator-cli/index.js 0`. Para uma versão específica, passe o número no lugar de `0`.

## Estrutura

```text
src/index.ts                 sobe o servidor e testa a conexão com o Postgres
src/http/app.ts              roteador em node:http (get/post/patch/delete, :param)
src/routes/posts.ts          endpoints de posts
src/db/posts.ts              SQL parametrizado; cada função recebe um Queryable
src/db/pool.ts               pool pg compartilhado
src/auth/api-key.ts          extração do Bearer e comparação da API key
src/services/create-draft-post.ts
src/mastra/agents/post-writer.ts
db/migrations/               SQL do postgrator
```

Quando mais de uma rota casa com o path, vence a que tem mais segmentos estáticos. Erro não tratado no handler vira `500` `{ "message": "Internal Server Error" }`, se os headers ainda não tiverem sido enviados.
