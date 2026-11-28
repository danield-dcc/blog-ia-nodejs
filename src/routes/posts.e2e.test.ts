import assert from "node:assert/strict";
import { after, describe, test } from "node:test";
import request from "supertest";
import { pool } from "../db/pool.ts";
import { createApp } from "../http/app.ts";
import { registerPostRoutes } from "./posts.ts";

const apiKey = "chave-e2e";

const generated = {
  title: "Título de teste",
  content: "Conteúdo de teste",
};

function app() {
  const server = createApp();
  registerPostRoutes(server, {
    db: pool,
    apiKey,
    generateBlogPost: async () => generated,
  });
  return server.callback();
}

type Post = { id: string; title: string };

function idsOf(body: { data: Post[] }): string[] {
  return body.data.map((post) => post.id);
}

async function remove(id: string | undefined) {
  if (!id) return;
  await pool.query("DELETE FROM posts WHERE id = $1", [id]);
}

describe("posts e2e", { concurrency: false }, () => {
  after(async () => {
    await pool.end();
  });

  test("rascunho não aparece na lista pública nem no GET por id", async () => {
    const http = request(app());
    let id: string | undefined;

    try {
      const created = await http.post("/posts/draft").send({ idea: "rascunho e2e" }).expect(201);
      id = created.body.data.id as string;

      const list = await http.get("/posts").expect(200);
      assert.equal(idsOf(list.body).includes(id), false);

      const one = await http.get(`/posts/${id}`).expect(200);
      assert.equal(one.body.data, null);
    } finally {
      await remove(id);
    }
  });

  test("aprovar torna o post público", async () => {
    const http = request(app());
    let id: string | undefined;

    try {
      const created = await http.post("/posts/draft").send({ idea: "aprovar e2e" }).expect(201);
      id = created.body.data.id as string;

      const approved = await http.patch(`/posts/${id}/approve`).expect(200);
      assert.equal(approved.body.data.id, id);
      assert.equal(approved.body.data.title, generated.title);
      assert.ok(approved.body.data.published_at);
      assert.ok(approved.body.data.approved_at);
      assert.equal(approved.body.data.rejected_at, null);

      const list = await http.get("/posts").expect(200);
      assert.equal(idsOf(list.body).includes(id), true);

      const one = await http.get(`/posts/${id}`).expect(200);
      assert.equal(one.body.data.id, id);
      assert.equal(one.body.data.content, generated.content);
    } finally {
      await remove(id);
    }
  });

  test("rejeitar tira o post da lista pública", async () => {
    const http = request(app());
    let id: string | undefined;

    try {
      const created = await http.post("/posts/draft").send({ idea: "rejeitar e2e" }).expect(201);
      id = created.body.data.id as string;
      await http.patch(`/posts/${id}/approve`).expect(200);

      const rejected = await http.delete(`/posts/${id}/reject`).expect(200);
      assert.equal(rejected.body.data.id, id);
      assert.equal(rejected.body.data.published_at, null);
      assert.equal(rejected.body.data.approved_at, null);
      assert.ok(rejected.body.data.rejected_at);

      const list = await http.get("/posts").expect(200);
      assert.equal(idsOf(list.body).includes(id), false);

      const one = await http.get(`/posts/${id}`).expect(200);
      assert.equal(one.body.data, null);
    } finally {
      await remove(id);
    }
  });

  test("include=all exige a chave e devolve o rascunho", async () => {
    const http = request(app());
    let id: string | undefined;

    try {
      const created = await http.post("/posts/draft").send({ idea: "listar tudo e2e" }).expect(201);
      id = created.body.data.id as string;

      await http.get("/posts?include=all").expect(403);

      const all = await http
        .get("/posts?include=all")
        .set("Authorization", `Bearer ${apiKey}`)
        .expect(200);
      assert.equal(idsOf(all.body).includes(id), true);
    } finally {
      await remove(id);
    }
  });
});
