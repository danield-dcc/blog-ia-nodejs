import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import type { Queryable } from "../db/posts.ts";
import { createApp } from "../http/app.ts";
import type { App } from "../http/app.ts";
import { registerPostRoutes } from "./posts.ts";
import type { BlogPostGenerator } from "./posts.ts";

const apiKey = "chave-teste";

const generated = {
  title: "Título gerado",
  content: "# Título gerado\n\nCorpo.",
};

const publicPost = {
  id: "post-1",
  title: "Como usar TypeScript",
  content: "# Como usar TypeScript\n\nUm guia prático.",
  created_at: "2026-11-08T15:00:00.000Z",
  published_at: "2026-11-14T15:00:00.000Z",
  approved_at: "2026-11-14T15:00:00.000Z",
  rejected_at: null,
};

type QueryCall = { text: string; values?: unknown[] };

function recordingDb(rows: unknown[]): Queryable & { calls: QueryCall[] } {
  const calls: QueryCall[] = [];
  return {
    calls,
    async query(text: string, values?: unknown[]) {
      calls.push({ text, values });
      return { rows };
    },
  };
}

function failingDb(): Queryable {
  return {
    async query() {
      throw new Error("banco indisponível");
    },
  };
}

function request(
  port: number,
  method: string,
  path: string,
  options?: { body?: string; headers?: Record<string, string> },
): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    const req = http.request({ port, method, path, headers: options?.headers }, (response) => {
      const chunks: Buffer[] = [];
      response.on("data", (chunk: Buffer) => chunks.push(chunk));
      response.on("end", () => {
        resolve({
          status: response.statusCode ?? 0,
          body: Buffer.concat(chunks).toString(),
        });
      });
    });
    req.on("error", reject);
    req.end(options?.body);
  });
}

async function withApp(
  db: Queryable,
  generateBlogPost: BlogPostGenerator,
  run: (port: number) => Promise<void>,
) {
  const app: App = createApp();
  registerPostRoutes(app, { db, generateBlogPost, apiKey });
  const server = app.listen(0);
  await new Promise<void>((resolve) => server.once("listening", resolve));

  try {
    const address = server.address() as AddressInfo;
    await run(address.port);
  } finally {
    await new Promise<void>((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()));
    });
  }
}

const idleGenerator: BlogPostGenerator = async () => generated;

test("GET /posts devolve os posts públicos", async () => {
  const db = recordingDb([publicPost]);

  await withApp(db, idleGenerator, async (port) => {
    const result = await request(port, "GET", "/posts");
    assert.equal(result.status, 200);
    assert.deepEqual(JSON.parse(result.body), { data: [publicPost] });
  });

  assert.equal(db.calls.length, 1);
  assert.match(db.calls[0]!.text, /published_at <= NOW\(\)/i);
  assert.match(db.calls[0]!.text, /approved_at IS NOT NULL/i);
  assert.match(db.calls[0]!.text, /rejected_at IS NULL/i);
});

test("GET /posts?include=all exige Bearer com a chave", async () => {
  const cases = [
    { headers: undefined },
    { headers: { authorization: "Basic chave-teste" } },
    { headers: { authorization: "Bearer outra-chave" } },
  ];

  for (const { headers } of cases) {
    const db = recordingDb([publicPost]);
    await withApp(db, idleGenerator, async (port) => {
      const result = await request(port, "GET", "/posts?include=all", { headers });
      assert.equal(result.status, 403);
      assert.deepEqual(JSON.parse(result.body), { message: "Forbidden" });
    });
    assert.equal(db.calls.length, 0);
  }
});

test("GET /posts?include=all com a chave devolve todos os posts", async () => {
  const db = recordingDb([publicPost]);

  await withApp(db, idleGenerator, async (port) => {
    const result = await request(port, "GET", "/posts?include=all", {
      headers: { authorization: `Bearer ${apiKey}` },
    });
    assert.equal(result.status, 200);
    assert.deepEqual(JSON.parse(result.body), { data: [publicPost] });
  });

  assert.equal(db.calls.length, 1);
  assert.doesNotMatch(db.calls[0]!.text, /WHERE/i);
});

test("GET /posts/:id devolve o post público", async () => {
  const db = recordingDb([publicPost]);

  await withApp(db, idleGenerator, async (port) => {
    const result = await request(port, "GET", "/posts/post-1");
    assert.equal(result.status, 200);
    assert.deepEqual(JSON.parse(result.body), { data: publicPost });
  });

  assert.deepEqual(db.calls[0]!.values, ["post-1"]);
  assert.match(db.calls[0]!.text, /WHERE id = \$1/i);
});

test("GET /posts/:id devolve data null quando não há linha", async () => {
  const db = recordingDb([]);

  await withApp(db, idleGenerator, async (port) => {
    const result = await request(port, "GET", "/posts/ausente");
    assert.equal(result.status, 200);
    assert.deepEqual(JSON.parse(result.body), { data: null });
  });
});

test("GET /posts responde 500 quando o banco falha", async () => {
  await withApp(failingDb(), idleGenerator, async (port) => {
    const result = await request(port, "GET", "/posts");
    assert.equal(result.status, 500);
    assert.deepEqual(JSON.parse(result.body), { message: "Failed to list posts" });
  });
});

test("GET /posts/:id responde 500 quando o banco falha", async () => {
  await withApp(failingDb(), idleGenerator, async (port) => {
    const result = await request(port, "GET", "/posts/post-1");
    assert.equal(result.status, 500);
    assert.deepEqual(JSON.parse(result.body), { message: "Failed to list posts" });
  });
});

test("PATCH /posts/:id/approve devolve o post aprovado", async () => {
  const db = recordingDb([publicPost]);

  await withApp(db, idleGenerator, async (port) => {
    const result = await request(port, "PATCH", "/posts/post-1/approve");
    assert.equal(result.status, 200);
    assert.deepEqual(JSON.parse(result.body), { data: publicPost });
  });

  assert.match(db.calls[0]!.text, /UPDATE posts/i);
  assert.equal(db.calls[0]!.values?.[0], "post-1");
});

test("PATCH /posts/:id/approve responde 404 quando o post não existe", async () => {
  const db = recordingDb([]);

  await withApp(db, idleGenerator, async (port) => {
    const result = await request(port, "PATCH", "/posts/ausente/approve");
    assert.equal(result.status, 404);
    assert.deepEqual(JSON.parse(result.body), { message: "Post not found" });
  });
});

test("PATCH /posts/:id/approve responde 500 quando o banco falha", async () => {
  await withApp(failingDb(), idleGenerator, async (port) => {
    const result = await request(port, "PATCH", "/posts/post-1/approve");
    assert.equal(result.status, 500);
    assert.deepEqual(JSON.parse(result.body), { message: "Failed to approve post" });
  });
});

test("DELETE /posts/:id/reject devolve o post rejeitado", async () => {
  const rejected = {
    ...publicPost,
    published_at: null,
    approved_at: null,
    rejected_at: publicPost.published_at,
  };
  const db = recordingDb([rejected]);

  await withApp(db, idleGenerator, async (port) => {
    const result = await request(port, "DELETE", "/posts/post-1/reject");
    assert.equal(result.status, 200);
    assert.deepEqual(JSON.parse(result.body), { data: rejected });
  });

  assert.match(db.calls[0]!.text, /UPDATE posts/i);
  assert.equal(db.calls[0]!.values?.[0], "post-1");
});

test("DELETE /posts/:id/reject responde 404 quando o post não existe", async () => {
  const db = recordingDb([]);

  await withApp(db, idleGenerator, async (port) => {
    const result = await request(port, "DELETE", "/posts/ausente/reject");
    assert.equal(result.status, 404);
    assert.deepEqual(JSON.parse(result.body), { message: "Post not found" });
  });
});

test("DELETE /posts/:id/reject responde 500 quando o banco falha", async () => {
  await withApp(failingDb(), idleGenerator, async (port) => {
    const result = await request(port, "DELETE", "/posts/post-1/reject");
    assert.equal(result.status, 500);
    assert.deepEqual(JSON.parse(result.body), { message: "Failed to reject post" });
  });
});

test("POST /posts/draft rejeita idea ausente, de outro tipo ou em branco", async () => {
  const bodies = [{}, { idea: 1 }, { idea: "   " }];

  for (const body of bodies) {
    const db = recordingDb([]);
    await withApp(db, idleGenerator, async (port) => {
      const result = await request(port, "POST", "/posts/draft", {
        body: JSON.stringify(body),
        headers: { "content-type": "application/json" },
      });
      assert.equal(result.status, 400);
      assert.deepEqual(JSON.parse(result.body), { message: "idea is required" });
    });
    assert.equal(db.calls.length, 0);
  }
});

test("POST /posts/draft persiste o texto gerado", async () => {
  const ideas: string[] = [];
  const db = recordingDb([]);
  db.query = async (text: string, values?: unknown[]) => {
    db.calls.push({ text, values });
    const [id, title, content, created_at, published_at, approved_at, rejected_at] = values ?? [];
    return {
      rows: [{ id, title, content, created_at, published_at, approved_at, rejected_at }],
    };
  };

  await withApp(
    db,
    async (idea) => {
      ideas.push(idea);
      return generated;
    },
    async (port) => {
      const result = await request(port, "POST", "/posts/draft", {
        body: JSON.stringify({ idea: "typescript no blog" }),
        headers: { "content-type": "application/json" },
      });
      assert.equal(result.status, 201);
      const payload = JSON.parse(result.body) as {
        data: { title: string; content: string; id: string };
      };
      assert.equal(payload.data.title, generated.title);
      assert.equal(payload.data.content, generated.content);
      assert.equal(typeof payload.data.id, "string");
    },
  );

  assert.deepEqual(ideas, ["typescript no blog"]);
  assert.match(db.calls[0]!.text, /INSERT INTO posts/i);
  assert.equal(db.calls[0]!.values?.[1], generated.title);
  assert.equal(db.calls[0]!.values?.[2], generated.content);
  assert.equal(db.calls[0]!.values?.[4], null);
  assert.equal(db.calls[0]!.values?.[5], null);
  assert.equal(db.calls[0]!.values?.[6], null);
});

test("POST /posts/draft responde 500 com JSON inválido ou falha do gerador", async () => {
  const db = recordingDb([]);

  await withApp(db, idleGenerator, async (port) => {
    const result = await request(port, "POST", "/posts/draft", {
      body: "não é json",
      headers: { "content-type": "application/json" },
    });
    assert.equal(result.status, 500);
    assert.deepEqual(JSON.parse(result.body), { message: "Failed to create post" });
  });

  await withApp(
    db,
    async () => {
      throw new Error("llm");
    },
    async (port) => {
      const result = await request(port, "POST", "/posts/draft", {
        body: JSON.stringify({ idea: "uma ideia" }),
        headers: { "content-type": "application/json" },
      });
      assert.equal(result.status, 500);
      assert.deepEqual(JSON.parse(result.body), { message: "Failed to create post" });
    },
  );

  assert.equal(db.calls.length, 0);
});
