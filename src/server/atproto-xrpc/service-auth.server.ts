/**
 * atproto inter-service auth (https://atproto.com/specs/xrpc#inter-service-authentication-jwt)
 * for the authenticated `fyi.atstore.*` XRPC methods.
 *
 * Third-party clients don't hold an AT Store session. They ask the user's PDS for a short-lived
 * JWT signed with the account's atproto signing key, either implicitly by proxying the call
 * (`atproto-proxy: <service DID>#atstore_appview`) or explicitly with
 * `com.atproto.server.getServiceAuth` and `Authorization: Bearer <jwt>`. We check the token was
 * minted for this service (`aud`) and this method (`lxm`), then verify the signature against the
 * `#atproto` key in the issuer's DID document.
 */
import type { Did } from "@atcute/lexicons/syntax";

import { getPublicKeyFromDidController, verifySig } from "@atcute/crypto";
import {
  CompositeDidDocumentResolver,
  PlcDidDocumentResolver,
  WebDidDocumentResolver,
} from "@atcute/identity-resolver";
import { isDid } from "@atcute/lexicons/syntax";

/** Fragment of the AT Store service entry in our DID document. */
export const ATSTORE_SERVICE_ID = "atstore_appview";
export const ATSTORE_SERVICE_TYPE = "AtstoreAppView";

function siteOrigin(): string | null {
  const raw =
    process.env.ATPROTO_BASE_URL?.trim() || process.env.BETTER_AUTH_URL?.trim();
  if (!raw) return null;
  try {
    return new URL(raw).origin;
  } catch {
    return null;
  }
}

/** Public origin of this deployment (e.g. `https://atstore.fyi`). */
export function getAtstoreServiceEndpoint(): string | null {
  return siteOrigin();
}

/**
 * Service DID for JWT `aud` checks and `/.well-known/did.json`. `ATSTORE_APPVIEW_DID` overrides;
 * otherwise `did:web:<host of ATPROTO_BASE_URL>` (`did:web:atstore.fyi` in production).
 */
export function getAtstoreServiceDid(): string | null {
  const override = process.env.ATSTORE_APPVIEW_DID?.trim();
  if (override) return override;
  const origin = siteOrigin();
  if (!origin) return null;
  // did:web percent-encodes the port separator.
  return `did:web:${new URL(origin).host.replace(":", "%3A")}`;
}

export class ServiceAuthError extends Error {
  readonly status = 401;
  constructor(
    readonly error:
      | "AuthenticationRequired"
      | "BadJwt"
      | "BadJwtAudience"
      | "BadJwtLexiconMethod"
      | "JwtExpired"
      | "BadJwtSignature",
    message: string,
  ) {
    super(message);
    this.name = "ServiceAuthError";
  }
}

type DidDocumentLike = {
  id?: unknown;
  verificationMethod?: Array<{
    id?: unknown;
    type?: unknown;
    publicKeyMultibase?: unknown;
  }>;
};

export type DidDocumentLoader = (
  did: string,
  options: { fresh: boolean },
) => Promise<DidDocumentLike | null>;

let compositeResolver: CompositeDidDocumentResolver<"plc" | "web"> | undefined;
const DID_DOC_TTL_MS = 10 * 60 * 1000;
const DID_DOC_CACHE_MAX = 5000;
const didDocCache = new Map<
  string,
  { doc: DidDocumentLike; expiresAt: number }
>();

/** Default loader: plc.directory / did:web, cached for ten minutes. */
export const resolveDidDocumentCached: DidDocumentLoader = async (
  did,
  { fresh },
) => {
  if (!fresh) {
    const hit = didDocCache.get(did);
    if (hit && hit.expiresAt > Date.now()) return hit.doc;
  }
  if (!did.startsWith("did:plc:") && !did.startsWith("did:web:")) {
    return null;
  }
  compositeResolver ??= new CompositeDidDocumentResolver({
    methods: {
      plc: new PlcDidDocumentResolver(),
      web: new WebDidDocumentResolver(),
    },
  });
  try {
    const doc = (await compositeResolver.resolve(
      did as Did<"plc" | "web">,
    )) as DidDocumentLike;
    if (didDocCache.size >= DID_DOC_CACHE_MAX) {
      const oldest = didDocCache.keys().next().value;
      if (oldest !== undefined) didDocCache.delete(oldest);
    }
    didDocCache.set(did, { doc, expiresAt: Date.now() + DID_DOC_TTL_MS });
    return doc;
  } catch {
    return null;
  }
};

function atprotoSigningKey(doc: DidDocumentLike, did: string) {
  const method = doc.verificationMethod?.find(
    (vm) => vm.id === `${did}#atproto` || vm.id === "#atproto",
  );
  if (
    !method ||
    typeof method.type !== "string" ||
    typeof method.publicKeyMultibase !== "string"
  ) {
    return null;
  }
  try {
    return getPublicKeyFromDidController({
      type: method.type,
      publicKeyMultibase: method.publicKeyMultibase,
    });
  } catch {
    return null;
  }
}

function decodeBase64urlJson(part: string): Record<string, unknown> | null {
  try {
    const value: unknown = JSON.parse(
      Buffer.from(part, "base64url").toString("utf8"),
    );
    return value && typeof value === "object" && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

/** Token types that look like JWTs but must never be accepted as service auth. */
const REJECTED_TYP = new Set(["at+jwt", "refresh+jwt", "dpop+jwt"]);

export interface VerifyServiceJwtOptions {
  /** This service's DID; tokens must name it (optionally `#atstore_appview`) as `aud`. */
  serviceDid: string;
  /** The XRPC method being called; must equal the token's `lxm`. */
  lxm: string;
  loadDidDocument?: DidDocumentLoader;
  now?: () => number;
}

/** Verify a service-auth JWT and return the caller's DID (`iss`). Throws `ServiceAuthError`. */
export async function verifyServiceJwt(
  jwt: string,
  {
    serviceDid,
    lxm,
    loadDidDocument = resolveDidDocumentCached,
    now = Date.now,
  }: VerifyServiceJwtOptions,
): Promise<string> {
  const parts = jwt.split(".");
  if (parts.length !== 3 || parts.some((p) => p.length === 0)) {
    throw new ServiceAuthError("BadJwt", "Malformed JWT.");
  }
  const [headerPart, payloadPart, sigPart] = parts as [string, string, string];

  const header = decodeBase64urlJson(headerPart);
  const payload = decodeBase64urlJson(payloadPart);
  if (!header || !payload) {
    throw new ServiceAuthError("BadJwt", "Malformed JWT.");
  }
  if (typeof header.alg !== "string") {
    throw new ServiceAuthError("BadJwt", "JWT is missing alg.");
  }
  if (typeof header.typ === "string" && REJECTED_TYP.has(header.typ)) {
    throw new ServiceAuthError(
      "BadJwt",
      "Not a service-auth token; get one from the PDS with com.atproto.server.getServiceAuth.",
    );
  }

  const { iss, aud, exp } = payload;
  if (typeof iss !== "string" || iss.includes("#") || !isDid(iss)) {
    throw new ServiceAuthError("BadJwt", "JWT iss must be an account DID.");
  }
  if (aud !== serviceDid && aud !== `${serviceDid}#${ATSTORE_SERVICE_ID}`) {
    throw new ServiceAuthError(
      "BadJwtAudience",
      `JWT aud must be ${serviceDid}.`,
    );
  }
  if (typeof exp !== "number" || !Number.isFinite(exp)) {
    throw new ServiceAuthError("BadJwt", "JWT is missing exp.");
  }
  if (now() / 1000 >= exp) {
    throw new ServiceAuthError("JwtExpired", "JWT has expired.");
  }
  if (payload.lxm !== lxm) {
    throw new ServiceAuthError(
      "BadJwtLexiconMethod",
      `JWT lxm must be ${lxm}.`,
    );
  }

  const signedBytes = new Uint8Array(
    Buffer.from(`${headerPart}.${payloadPart}`, "utf8"),
  );
  const sigBytes = new Uint8Array(Buffer.from(sigPart, "base64url"));

  const verifyWith = async (fresh: boolean) => {
    const doc = await loadDidDocument(iss, { fresh });
    const key = doc ? atprotoSigningKey(doc, iss) : null;
    if (!key || key.jwtAlg !== header.alg) return false;
    try {
      // Matches the reference implementation: PDSes may emit high-S signatures.
      return await verifySig(key, sigBytes, signedBytes, {
        allowMalleableSig: true,
      });
    } catch {
      return false;
    }
  };

  // Retry once with a fresh DID document in case the signing key was rotated.
  if ((await verifyWith(false)) || (await verifyWith(true))) {
    return iss;
  }
  throw new ServiceAuthError(
    "BadJwtSignature",
    "JWT signature does not match the issuer's atproto signing key.",
  );
}

/** The bearer token from `Authorization`, or `null` when the header is absent. */
export function bearerTokenFromRequest(request: Request): string | null {
  const header = request.headers.get("authorization")?.trim();
  if (!header) return null;
  const match = /^Bearer\s+(\S+)$/i.exec(header);
  if (!match?.[1]) {
    throw new ServiceAuthError(
      "BadJwt",
      "Authorization must be a Bearer service-auth JWT.",
    );
  }
  return match[1];
}
