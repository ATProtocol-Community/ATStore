import type { PrivateKeyExportable } from "@atcute/crypto";

import {
  P256PrivateKeyExportable,
  Secp256k1PrivateKeyExportable,
} from "@atcute/crypto";
import { beforeAll, describe, expect, it } from "vitest";

import type { DidDocumentLoader } from "./service-auth.server";

import {
  ServiceAuthError,
  bearerTokenFromRequest,
  getAtstoreServiceDid,
  verifyServiceJwt,
} from "./service-auth.server";

const USER = "did:plc:alice123";
const SERVICE = "did:web:atstore.fyi";
const LXM = "fyi.atstore.notifications.list";
const NOW_MS = Date.UTC(2026, 11, 13, 12, 0, 0);
const now = () => NOW_MS;

function b64url(value: unknown): string {
  return Buffer.from(JSON.stringify(value), "utf8").toString("base64url");
}

async function signJwt(
  key: PrivateKeyExportable,
  payload: Record<string, unknown>,
  headerOverride?: Record<string, unknown>,
): Promise<string> {
  const header = headerOverride ?? { typ: "JWT", alg: key.jwtAlg };
  const signingInput = `${b64url(header)}.${b64url(payload)}`;
  const sig = await key.sign(new TextEncoder().encode(signingInput));
  return `${signingInput}.${Buffer.from(sig).toString("base64url")}`;
}

async function didDocFor(key: PrivateKeyExportable) {
  return {
    id: USER,
    verificationMethod: [
      {
        id: `${USER}#atproto`,
        type: "Multikey",
        controller: USER,
        publicKeyMultibase: await key.exportPublicKey("multikey"),
      },
    ],
  };
}

function basePayload(overrides: Record<string, unknown> = {}) {
  return {
    iss: USER,
    aud: SERVICE,
    lxm: LXM,
    iat: NOW_MS / 1000 - 5,
    exp: NOW_MS / 1000 + 60,
    jti: "abc",
    ...overrides,
  };
}

async function expectAuthError(promise: Promise<unknown>, error: string) {
  await expect(promise).rejects.toBeInstanceOf(ServiceAuthError);
  await expect(promise).rejects.toMatchObject({ error });
}

describe("verifyServiceJwt", () => {
  let p256: PrivateKeyExportable;
  let k256: PrivateKeyExportable;
  let loadP256Doc: DidDocumentLoader;

  beforeAll(async () => {
    p256 = await P256PrivateKeyExportable.createKeypair();
    k256 = await Secp256k1PrivateKeyExportable.createKeypair();
    const doc = await didDocFor(p256);
    loadP256Doc = async () => doc;
  });

  it("returns the issuer DID for a valid ES256 token", async () => {
    const jwt = await signJwt(p256, basePayload());
    await expect(
      verifyServiceJwt(jwt, {
        serviceDid: SERVICE,
        lxm: LXM,
        loadDidDocument: loadP256Doc,
        now,
      }),
    ).resolves.toBe(USER);
  });

  it("accepts a valid ES256K token", async () => {
    const doc = await didDocFor(k256);
    const jwt = await signJwt(k256, basePayload());
    await expect(
      verifyServiceJwt(jwt, {
        serviceDid: SERVICE,
        lxm: LXM,
        loadDidDocument: async () => doc,
        now,
      }),
    ).resolves.toBe(USER);
  });

  it("accepts aud with the #atstore_appview fragment (PDS proxying)", async () => {
    const jwt = await signJwt(
      p256,
      basePayload({ aud: `${SERVICE}#atstore_appview` }),
    );
    await expect(
      verifyServiceJwt(jwt, {
        serviceDid: SERVICE,
        lxm: LXM,
        loadDidDocument: loadP256Doc,
        now,
      }),
    ).resolves.toBe(USER);
  });

  it("rejects a token for another service", async () => {
    const jwt = await signJwt(
      p256,
      basePayload({ aud: "did:web:api.bsky.app" }),
    );
    await expectAuthError(
      verifyServiceJwt(jwt, {
        serviceDid: SERVICE,
        lxm: LXM,
        loadDidDocument: loadP256Doc,
        now,
      }),
      "BadJwtAudience",
    );
  });

  it("rejects a token for another method, or with no lxm", async () => {
    const other = await signJwt(
      p256,
      basePayload({ lxm: "fyi.atstore.notifications.markRead" }),
    );
    await expectAuthError(
      verifyServiceJwt(other, {
        serviceDid: SERVICE,
        lxm: LXM,
        loadDidDocument: loadP256Doc,
        now,
      }),
      "BadJwtLexiconMethod",
    );
    const missing = await signJwt(p256, basePayload({ lxm: undefined }));
    await expectAuthError(
      verifyServiceJwt(missing, {
        serviceDid: SERVICE,
        lxm: LXM,
        loadDidDocument: loadP256Doc,
        now,
      }),
      "BadJwtLexiconMethod",
    );
  });

  it("rejects an expired token", async () => {
    const jwt = await signJwt(p256, basePayload({ exp: NOW_MS / 1000 - 1 }));
    await expectAuthError(
      verifyServiceJwt(jwt, {
        serviceDid: SERVICE,
        lxm: LXM,
        loadDidDocument: loadP256Doc,
        now,
      }),
      "JwtExpired",
    );
  });

  it("rejects a token signed by a different key", async () => {
    const jwt = await signJwt(k256, basePayload(), {
      typ: "JWT",
      alg: "ES256",
    });
    await expectAuthError(
      verifyServiceJwt(jwt, {
        serviceDid: SERVICE,
        lxm: LXM,
        loadDidDocument: loadP256Doc,
        now,
      }),
      "BadJwtSignature",
    );
  });

  it("rejects a tampered payload", async () => {
    const jwt = await signJwt(p256, basePayload());
    const [header, , sig] = jwt.split(".");
    const forged = `${header}.${b64url(basePayload({ iss: "did:plc:mallory" }))}.${sig}`;
    await expectAuthError(
      verifyServiceJwt(forged, {
        serviceDid: SERVICE,
        lxm: LXM,
        loadDidDocument: async () => ({
          ...(await loadP256Doc(USER, { fresh: false })),
          id: "did:plc:mallory",
          verificationMethod: [
            {
              id: "did:plc:mallory#atproto",
              type: "Multikey",
              publicKeyMultibase: await p256.exportPublicKey("multikey"),
            },
          ],
        }),
        now,
      }),
      "BadJwtSignature",
    );
  });

  it("re-resolves the DID document once when the cached key is stale", async () => {
    const stale = await didDocFor(k256);
    const current = await didDocFor(p256);
    const calls: Array<boolean> = [];
    const jwt = await signJwt(p256, basePayload());
    await expect(
      verifyServiceJwt(jwt, {
        serviceDid: SERVICE,
        lxm: LXM,
        loadDidDocument: async (_did, { fresh }) => {
          calls.push(fresh);
          return fresh ? current : stale;
        },
        now,
      }),
    ).resolves.toBe(USER);
    expect(calls).toEqual([false, true]);
  });

  it("rejects OAuth access tokens and malformed input", async () => {
    const access = await signJwt(p256, basePayload(), {
      typ: "at+jwt",
      alg: "ES256",
    });
    await expectAuthError(
      verifyServiceJwt(access, {
        serviceDid: SERVICE,
        lxm: LXM,
        loadDidDocument: loadP256Doc,
        now,
      }),
      "BadJwt",
    );
    await expectAuthError(
      verifyServiceJwt("not-a-jwt", {
        serviceDid: SERVICE,
        lxm: LXM,
        loadDidDocument: loadP256Doc,
        now,
      }),
      "BadJwt",
    );
  });

  it("rejects an issuer with a service fragment", async () => {
    const jwt = await signJwt(
      p256,
      basePayload({ iss: `${USER}#atproto_labeler` }),
    );
    await expectAuthError(
      verifyServiceJwt(jwt, {
        serviceDid: SERVICE,
        lxm: LXM,
        loadDidDocument: loadP256Doc,
        now,
      }),
      "BadJwt",
    );
  });
});

describe("bearerTokenFromRequest", () => {
  it("reads Bearer tokens and ignores requests without Authorization", () => {
    expect(
      bearerTokenFromRequest(
        new Request("https://x.test", {
          headers: { Authorization: "Bearer a.b.c" },
        }),
      ),
    ).toBe("a.b.c");
    expect(bearerTokenFromRequest(new Request("https://x.test"))).toBeNull();
  });

  it("rejects other schemes", () => {
    expect(() =>
      bearerTokenFromRequest(
        new Request("https://x.test", {
          headers: { Authorization: "DPoP a.b.c" },
        }),
      ),
    ).toThrow(ServiceAuthError);
  });
});

describe("getAtstoreServiceDid", () => {
  it("derives did:web from ATPROTO_BASE_URL, encoding the port", () => {
    const prev = {
      base: process.env.ATPROTO_BASE_URL,
      override: process.env.ATSTORE_APPVIEW_DID,
    };
    try {
      delete process.env.ATSTORE_APPVIEW_DID;
      process.env.ATPROTO_BASE_URL = "https://atstore.fyi/";
      expect(getAtstoreServiceDid()).toBe("did:web:atstore.fyi");
      process.env.ATPROTO_BASE_URL = "http://localhost:3000";
      expect(getAtstoreServiceDid()).toBe("did:web:localhost%3A3000");
      process.env.ATSTORE_APPVIEW_DID = "did:web:example.com";
      expect(getAtstoreServiceDid()).toBe("did:web:example.com");
    } finally {
      if (prev.base === undefined) delete process.env.ATPROTO_BASE_URL;
      else process.env.ATPROTO_BASE_URL = prev.base;
      if (prev.override === undefined) delete process.env.ATSTORE_APPVIEW_DID;
      else process.env.ATSTORE_APPVIEW_DID = prev.override;
    }
  });
});
