import assert from "node:assert/strict";
import { test } from "node:test";
import { apiKeyMatches, bearerToken } from "./api-key.ts";

test("bearerToken devolve o token quando o esquema é Bearer", () => {
  assert.equal(bearerToken("Bearer secret"), "secret");
  assert.equal(bearerToken("bearer secret"), "secret");
});

test("bearerToken devolve null sem header, com esquema diferente ou sem token", () => {
  assert.equal(bearerToken(undefined), null);
  assert.equal(bearerToken("Basic secret"), null);
  assert.equal(bearerToken("Bearer"), null);
  assert.equal(bearerToken("Bearer "), null);
  assert.equal(bearerToken("Bearer secret extra"), null);
});

test("apiKeyMatches aceita somente a chave esperada", () => {
  assert.equal(apiKeyMatches("secret", "secret"), true);
  assert.equal(apiKeyMatches("other", "secret"), false);
  assert.equal(apiKeyMatches("secret", "secrets"), false);
});

test("apiKeyMatches rejeita chave ausente ou vazia sem lançar", () => {
  assert.equal(apiKeyMatches("secret", undefined), false);
  assert.equal(apiKeyMatches("secret", ""), false);
  assert.equal(apiKeyMatches("", "secret"), false);
});
