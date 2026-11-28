# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Overview

Blog API in Node.js + TypeScript where posts are drafted by an LLM agent (Mastra, `openai/gpt-4o-mini`) from an "idea", stored in PostgreSQL, and must be approved before they become public. Code comments, test names, agent prompts and commit subjects are in Portuguese.

## Commands

- `npm run local:setup` — copies `.env.example` → `.env.local`, starts Postgres (docker compose), runs migrations. Fill `API_KEY` and `OPENAI_API_KEY` in `.env.local`.
- `npm run dev` — runs `src/index.ts` with `--watch`, loading `.env.local`.
- `npm test` — `node --test src/**/*.test.ts`. Single file: `node --test src/db/posts.test.ts`; single test: add `--test-name-pattern="<regex>"`.
- `npm run lint` / `lint:fix` (oxlint), `npm run fmt` / `fmt:check` (oxfmt).
- `npx tsc` — type-check only (`noEmit`).
- `npm run db:migrate`, `db:migrate:undo` (back to 0), `db:migrate:to <version>` — postgrator-cli, configured by `.postgratorrc.js` from `DATABASE_URL`.
- `npm run build` — builds the Docker image (there is no JS build step).

## Runtime / TypeScript

- Node ≥ 24 runs `.ts` files directly via type stripping — no compiler, no bundler, no `dist/`. Therefore only erasable TS syntax is allowed (`erasableSyntaxOnly`: no enums, namespaces, parameter properties), type-only imports must use `import type` (`verbatimModuleSyntax`), and relative imports must include the `.ts` extension.
- ESM only (`"type": "module"`).

## Architecture

Request flow: `src/index.ts` → `createApp()` (`src/http/app.ts`) → `registerPostRoutes(app)` (`src/routes/posts.ts`) → db functions (`src/db/posts.ts`) / Mastra agent (`src/mastra`).

- **No web framework.** `src/http/app.ts` is a hand-written router over `node:http`: `app.get/post/patch/delete(path, handler)` with `:param` segments exposed as `request.params`; when several routes match, the one with more static segments wins. Unmatched → 404 JSON; uncaught handler errors → 500 JSON. Handlers write responses with `response.writeHead` + `response.end(JSON.stringify(...))` and parse JSON bodies manually from `data`/`end` events. Responses are `{ data }` on success, `{ message }` on error.
- **DB layer** (`src/db/posts.ts`): plain parameterized SQL via `pg`. Every function takes a `Queryable` (anything with `query(text, values)`) as first argument, so routes pass the shared `pool` (`src/db/pool.ts`) and tests pass a fake object — no test DB needed. Rows are mapped to `Post` with timestamps as ISO strings.
- **Post lifecycle** is encoded in nullable timestamps on `posts` (`created_at`, `published_at`, `approved_at`, `rejected_at`):
  - `POST /posts/draft` `{ idea }` → `generateBlogPost` (structured output validated by a zod schema) → `createDraftPost` (nanoid id, all nulls) → `insertPost`.
  - `PATCH /posts/:id/approve` sets `approved_at` = `published_at` = now, clears `rejected_at`.
  - `DELETE /posts/:id/reject` sets `rejected_at`, clears the other two.
  - Public = `published_at <= NOW() AND approved_at IS NOT NULL AND rejected_at IS NULL`. `GET /posts` and `GET /posts/:id` only return public posts; `GET /posts?include=all` returns everything but requires `Authorization: Bearer <API_KEY>` (`src/auth/api-key.ts`, constant-time compare).
- **Migrations** live in `db/migrations/` using postgrator naming `NNN.do.<name>.sql` / `NNN.undo.<name>.sql` (`src/db/migrate.test.ts` checks the files exist).

## Tests

`node:test` + `node:assert/strict`, colocated as `*.test.ts`. DB tests use a fake `Queryable` that records SQL/values; HTTP tests start the app on port 0 and make real `http` requests. The LLM is not called in tests.

## Git workflow

lefthook runs lint-staged (oxfmt + oxlint --fix) on pre-commit and commitlint (Conventional Commits) on commit-msg. Commit style in history: `feat: <descrição em português>`.
