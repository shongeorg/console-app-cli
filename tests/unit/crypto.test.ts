import { createHmac, randomBytes } from "node:crypto";
import { env } from "@finflow/config";
import { describe, expect, it } from "vitest";
import {
  constantTimeEqual,
  decryptSecret,
  encryptSecret,
  generateOpaqueToken,
  generateTotpSecret,
  hashSecret,
  signWebhookPayload,
  totp,
  verifyWebhookSignature,
} from "../../packages/shared/src/crypto.js";

// RFC 6238 test secret: base32 encoding of ASCII "12345678901234567890".
const RFC_SECRET = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ";

describe("crypto helpers", () => {
  it("produces deterministic six-digit codes for a fixed counter step", () => {
    expect(totp(RFC_SECRET, 1)).toBe("287082");
    expect(totp(RFC_SECRET, 1)).toBe(totp(RFC_SECRET, 1));
    expect(totp(RFC_SECRET, 1)).toMatch(/^\d{6}$/);
  });

  it("matches the RFC 6238 six-digit TOTP vectors", () => {
    // Counter steps derived from RFC 6238 Appendix B timestamps (T / 30s).
    expect(totp(RFC_SECRET, 1)).toBe("287082");
    expect(totp(RFC_SECRET, 37_037_036)).toBe("081804");
    expect(totp(RFC_SECRET, 37_037_037)).toBe("050471");
  });

  it("generates base32 TOTP secrets that produce stable six-digit codes", () => {
    const secret = generateTotpSecret();
    expect(secret).toMatch(/^[A-Z2-7]{32}$/);
    const step = 1_900_000_000;
    expect(totp(secret, step)).toBe(totp(secret, step));
    expect(totp(secret, step)).toMatch(/^\d{6}$/);
    expect(totp(secret.toLowerCase(), step)).toBe(totp(secret, step));
  });

  it("compares secrets in constant time", () => {
    const value = randomBytes(16).toString("hex");
    const changed = `${value.startsWith("a") ? "b" : "a"}${value.slice(1)}`;
    expect(constantTimeEqual(value, value)).toBe(true);
    expect(constantTimeEqual(value, changed)).toBe(false);
    expect(constantTimeEqual(value, `${value}extra`)).toBe(false);
  });

  it("hashes with the configured JWT secret", () => {
    const expected = createHmac("sha256", env.JWT_SECRET).update("refresh-token").digest("hex");
    expect(hashSecret("refresh-token")).toBe(expected);
    expect(hashSecret("refresh-token")).toBe(hashSecret("refresh-token"));
    expect(hashSecret("other")).not.toBe(expected);
  });

  it("generates prefixed opaque tokens", () => {
    const first = generateOpaqueToken("ffrt");
    const second = generateOpaqueToken("ffrt");
    expect(first).toMatch(/^ffrt_[A-Za-z0-9_-]+$/);
    expect(first).not.toBe(second);
  });

  it("encrypts and decrypts secrets with authenticated encryption", () => {
    const plaintext = "integration-secret:🚀";
    const stored = encryptSecret(plaintext);
    expect(stored).toMatch(/^v1:[A-Za-z0-9_-]+:[A-Za-z0-9_-]+:[A-Za-z0-9_-]+$/);
    expect(decryptSecret(stored)).toBe(plaintext);
    expect(encryptSecret(plaintext)).not.toBe(stored);
  });

  it("rejects malformed or tampered encrypted secrets", () => {
    expect(() => decryptSecret("v2:abc:def:ghi")).toThrow(/Invalid encrypted secret/);
    expect(() => decryptSecret("not-an-envelope")).toThrow(/Invalid encrypted secret/);

    const parts = encryptSecret("important").split(":");
    const ciphertext = parts[3];
    expect(ciphertext).toBeDefined();
    const flipped = ciphertext === "A" ? "B" : `${ciphertext?.slice(0, -1)}A`;
    const tampered = `${parts[0]}:${parts[1]}:${parts[2]}:${flipped}`;
    expect(() => decryptSecret(tampered)).toThrow(/Unable to decrypt secret/);
  });

  it("signs and verifies webhook payloads", () => {
    const secret = "webhook-secret";
    const payload = JSON.stringify({ type: "payment.created", id: "payment-1" });
    const signature = signWebhookPayload(secret, payload);
    const expected = `sha256=${createHmac("sha256", secret).update(payload).digest("hex")}`;

    expect(signature).toBe(expected);
    expect(verifyWebhookSignature(secret, payload, signature)).toBe(true);
    expect(verifyWebhookSignature(secret, payload, `sha256=${"0".repeat(64)}`)).toBe(false);
    expect(verifyWebhookSignature("other-secret", payload, signature)).toBe(false);
  });
});
