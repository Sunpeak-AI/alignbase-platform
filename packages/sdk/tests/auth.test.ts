import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { EnvTokenAuth, StaticTokenAuth } from "../src/auth.js";

describe("EnvTokenAuth", () => {
  const VAR = "ALIGNBASE_TOKEN_TEST";
  let saved: string | undefined;

  beforeEach(() => {
    saved = process.env[VAR];
    delete process.env[VAR];
  });

  afterEach(() => {
    if (saved === undefined) delete process.env[VAR];
    else process.env[VAR] = saved;
  });

  it("returns the token when the env var is set", () => {
    process.env[VAR] = "tok_123";
    expect(new EnvTokenAuth(VAR).getToken()).toBe("tok_123");
  });

  it("throws a clear error when the env var is missing", () => {
    expect(() => new EnvTokenAuth(VAR).getToken()).toThrow(/not set/);
  });
});

describe("StaticTokenAuth", () => {
  it("returns the token it was constructed with", () => {
    expect(new StaticTokenAuth("tok_abc").getToken()).toBe("tok_abc");
  });
});
