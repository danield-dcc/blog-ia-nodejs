import { apiKeyMatches, bearerToken } from "../auth/api-key.ts";
import { pool } from "../db/pool.ts";
import {
  approvePost,
  findPostById,
  insertPost,
  listAllPosts,
  listAllPublishedAndApprovedPosts,
  rejectPost,
} from "../db/posts.ts";
import type { Queryable } from "../db/posts.ts";
import type { App } from "../http/app.ts";
import { generateBlogPost as generateBlogPostWithAgent } from "../mastra/index.ts";
import { createDraftPost } from "../services/create-draft-post.ts";

export type BlogPostGenerator = (idea: string) => Promise<{ title: string; content: string }>;

export type PostRouteDeps = {
  db: Queryable;
  generateBlogPost: BlogPostGenerator;
  apiKey: string | undefined;
};

function defaultDeps(): PostRouteDeps {
  return {
    db: pool,
    generateBlogPost: generateBlogPostWithAgent,
    apiKey: process.env.API_KEY,
  };
}

export function registerPostRoutes(app: App, deps: PostRouteDeps = defaultDeps()) {
  const { db, generateBlogPost, apiKey } = deps;

  app.get("/posts", async (request, response) => {
    try {
      const url = new URL(request.url ?? "/", "http://localhost");
      const includeAll = url.searchParams.get("include") === "all";

      if (includeAll) {
        const header = request.headers.authorization;
        const token = bearerToken(typeof header === "string" ? header : undefined);
        if (!token || !apiKeyMatches(token, apiKey)) {
          response.writeHead(403, { "Content-Type": "application/json" });
          response.end(JSON.stringify({ message: "Forbidden" }));
          return;
        }
      }

      //Se a API key for valida retorna todos os posts
      const posts = includeAll
        ? await listAllPosts(db)
        : await listAllPublishedAndApprovedPosts(db);
      response.writeHead(200, { "Content-Type": "application/json" });
      response.end(JSON.stringify({ data: posts }));
    } catch {
      response.writeHead(500, { "Content-Type": "application/json" });
      response.end(JSON.stringify({ message: "Failed to list posts" }));
    }
  });

  app.get("/posts/:id", async (request, response) => {
    try {
      const post = await findPostById(db, request.params.id);
      response.writeHead(200, { "Content-Type": "application/json" });
      response.end(JSON.stringify({ data: post }));
    } catch {
      response.writeHead(500, { "Content-Type": "application/json" });
      response.end(JSON.stringify({ message: "Failed to list posts" }));
    }
  });

  app.patch("/posts/:id/approve", async (request, response) => {
    try {
      const post = await approvePost(db, request.params.id);

      if (!post) {
        response.writeHead(404, { "Content-Type": "application/json" });
        response.end(JSON.stringify({ message: "Post not found" }));
        return;
      }

      response.writeHead(200, { "Content-Type": "application/json" });
      response.end(JSON.stringify({ data: post }));
    } catch {
      response.writeHead(500, { "Content-Type": "application/json" });
      response.end(JSON.stringify({ message: "Failed to approve post" }));
    }
  });

  app.delete("/posts/:id/reject", async (request, response) => {
    try {
      const post = await rejectPost(db, request.params.id);

      if (!post) {
        response.writeHead(404, { "Content-Type": "application/json" });
        response.end(JSON.stringify({ message: "Post not found" }));
        return;
      }

      response.writeHead(200, { "Content-Type": "application/json" });
      response.end(JSON.stringify({ data: post }));
    } catch {
      response.writeHead(500, { "Content-Type": "application/json" });
      response.end(JSON.stringify({ message: "Failed to reject post" }));
    }
  });

  app.post("/posts/draft", (request, response) => {
    const bodyBuffer: Buffer[] = [];

    request.on("data", (chunk) => bodyBuffer.push(chunk));
    request.on("end", async () => {
      try {
        const bodyString = Buffer.concat(bodyBuffer).toString();
        const body = JSON.parse(bodyString) as { idea?: unknown };

        if (typeof body.idea !== "string" || body.idea.trim() === "") {
          response.writeHead(400, { "Content-Type": "application/json" });
          response.end(JSON.stringify({ message: "idea is required" }));
          return;
        }

        const generated = await generateBlogPost(body.idea);
        const post = createDraftPost(generated);
        const saved = await insertPost(db, post);

        response.writeHead(201, { "Content-Type": "application/json" });
        response.end(JSON.stringify({ data: saved }));
      } catch {
        response.writeHead(500, { "Content-Type": "application/json" });
        response.end(JSON.stringify({ message: "Failed to create post" }));
      }
    });
  });
}
