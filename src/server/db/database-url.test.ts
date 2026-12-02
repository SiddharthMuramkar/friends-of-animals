import { describe, expect, it } from "vitest";

import { directTls } from "./database-url";

describe("directTls", () => {
  it("negotiates TLS directly when sslmode always encrypts", () => {
    for (const mode of ["require", "verify-ca", "verify-full"]) {
      expect(directTls(`postgres://h/foa?sslmode=${mode}`)).toEqual({
        sslnegotiation: "direct",
      });
    }
  });

  it("leaves URLs without TLS, or with optional TLS, alone", () => {
    for (const url of [
      "postgres://foa:foa@localhost:5432/foa",
      "postgres://h/foa?sslmode=disable",
      "postgres://h/foa?sslmode=prefer",
      "postgres://h/foa?sslmode=allow",
    ]) {
      expect(directTls(url)).toEqual({});
    }
  });

  it("lets the URL's own sslnegotiation win", () => {
    expect(
      directTls("postgres://h/foa?sslmode=verify-full&sslnegotiation=postgres")
    ).toEqual({});
  });
});
