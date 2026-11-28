import { createApp } from "./http/app.ts";
import { registerPostRoutes } from "./routes/posts.ts";
import { pool } from "./db/pool.ts";

const { API_PORT, API_HOST, API_PROTOCOL } = process.env;

const app = createApp();

registerPostRoutes(app);

app.listen(API_PORT, () => {
  console.log(`Servidor em ${API_PROTOCOL}://${API_HOST}:${API_PORT}`);
  console.log("Press CTRL+C to stop");
});

pool.query("SELECT 1").catch((error: unknown) => {
  console.error("PostgreSQL connection failed", error);
});
