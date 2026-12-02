import { describe, expect, it } from "vitest";

import { FILE_PURPOSES } from "./purposes";
import {
  publicBucketFor,
  publicCopyKeyFor,
  quarantineKeyFor,
  RESERVED_FOLDERS,
  storageKeyFor,
  storagePrefixFor,
  storagePrefixOf,
  uploadKeyFor,
} from "./storage-key";

const FILE_ID = "01938a00-1234-7abc-8def-0123456789ab";

describe("storagePrefixFor", () => {
  it("uses no prefix in production, which has its own buckets", () => {
    expect(storagePrefixFor({ APP_ENV: "production" })).toBe("");
  });

  it("gives ci and local runs their own prefix", () => {
    expect(storagePrefixFor({ APP_ENV: "ci" })).toBe("ci/");
    expect(storagePrefixFor({ APP_ENV: "local" })).toBe("local/");
    expect(storagePrefixFor({})).toBe("local/");
  });
});

describe("storageKeyFor", () => {
  it("puts the file under its environment prefix and purpose", () => {
    expect(
      storageKeyFor({
        prefix: "pr-12/",
        purpose: "test_upload",
        fileId: FILE_ID,
      })
    ).toBe(`pr-12/test_upload/${FILE_ID}`);
    expect(
      storageKeyFor({ prefix: "", purpose: "test_upload", fileId: FILE_ID })
    ).toBe(`test_upload/${FILE_ID}`);
  });

  it("refuses an id or prefix that could escape its folder", () => {
    for (const fileId of ["../x", "a/b", "", FILE_ID.toUpperCase()]) {
      expect(() =>
        storageKeyFor({ prefix: "local/", purpose: "test_upload", fileId })
      ).toThrow();
    }
    for (const prefix of ["local", "/local/", "../", "a/b/", "Local/"]) {
      expect(() =>
        storageKeyFor({ prefix, purpose: "test_upload", fileId: FILE_ID })
      ).toThrow();
    }
  });
});

describe("quarantineKeyFor", () => {
  it("moves a file to the quarantine folder under the same prefix", () => {
    expect(quarantineKeyFor({ prefix: "ci/", fileId: FILE_ID })).toBe(
      `ci/quarantine/${FILE_ID}`
    );
  });
});

describe("uploadKeyFor", () => {
  it("has the browser PUT to the incoming folder, never the storage key", () => {
    expect(uploadKeyFor({ prefix: "pr-12/", fileId: FILE_ID })).toBe(
      `pr-12/incoming/${FILE_ID}`
    );
    expect(uploadKeyFor({ prefix: "", fileId: FILE_ID })).toBe(
      `incoming/${FILE_ID}`
    );
    for (const purpose of FILE_PURPOSES) {
      expect(uploadKeyFor({ prefix: "local/", fileId: FILE_ID })).not.toBe(
        storageKeyFor({ prefix: "local/", purpose, fileId: FILE_ID })
      );
    }
  });

  it("refuses an id or prefix that could escape its folder", () => {
    expect(() => uploadKeyFor({ prefix: "local/", fileId: "../x" })).toThrow();
    expect(() => uploadKeyFor({ prefix: "../", fileId: FILE_ID })).toThrow();
  });
});

describe("the layout's own folders", () => {
  it("are never a purpose's name", () => {
    for (const purpose of FILE_PURPOSES) {
      expect(RESERVED_FOLDERS).not.toContain(purpose);
    }
    expect(() =>
      storageKeyFor({
        prefix: "local/",
        purpose: "incoming" as never,
        fileId: FILE_ID,
      })
    ).toThrow();
  });
});

describe("storagePrefixOf", () => {
  it("finds the environment prefix a file is stored under", () => {
    for (const prefix of ["", "local/", "pr-12/", "br-abcd1234/"]) {
      expect(
        storagePrefixOf({
          id: FILE_ID,
          purpose: "test_upload",
          storageKey: storageKeyFor({
            prefix,
            purpose: "test_upload",
            fileId: FILE_ID,
          }),
        })
      ).toBe(prefix);
    }
  });

  it("refuses a key that isn't the file's own", () => {
    expect(() =>
      storagePrefixOf({
        id: FILE_ID,
        purpose: "test_upload",
        storageKey: `local/quarantine/${FILE_ID}`,
      })
    ).toThrow();
  });
});

describe("publicBucketFor", () => {
  it("names the public bucket beside each private one", () => {
    expect(publicBucketFor("foa-files")).toBe("foa-files-public");
    expect(publicBucketFor("local")).toBe("local-public");
  });

  it("refuses a name that would be too long for a bucket", () => {
    expect(() => publicBucketFor("b".repeat(57))).toThrow();
    expect(publicBucketFor("b".repeat(56))).toHaveLength(63);
  });
});

describe("publicCopyKeyFor", () => {
  it("keeps public copies in a folder of their own, apart from the original", () => {
    expect(
      publicCopyKeyFor({
        prefix: "pr-12/",
        purpose: "cms_image",
        fileId: FILE_ID,
        kind: "post_cover_1200",
      })
    ).toBe(`pr-12/public/cms_image/${FILE_ID}/post_cover_1200.webp`);
    expect(RESERVED_FOLDERS).toContain("public");
  });

  it("refuses anything that isn't a prefix or a file id", () => {
    for (const unsafe of [
      { prefix: "../", fileId: FILE_ID },
      { prefix: "local/", fileId: "../../etc" },
    ]) {
      expect(() =>
        publicCopyKeyFor({
          ...unsafe,
          purpose: "cms_image",
          kind: "post_inline_960",
        })
      ).toThrow();
    }
  });
});
