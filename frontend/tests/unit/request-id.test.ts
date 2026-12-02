import { describe, expect, it } from "vitest";
import { ApiError, requestIdOf } from "@/lib/api";

/**
 * v1.24 part 1 (SPEC.md §9.15): the "Request ID" line is shown only when the backend sent an id,
 * which it does only for a SUPER_ADMIN. requestIdOf() decides whether the line is rendered.
 */
describe("requestIdOf", () => {
  it("returns the id of an ApiError that carries one (SUPER_ADMIN response)", () => {
    expect(requestIdOf(new ApiError(404, "সভা পাওয়া যায়নি", "req-id-12345678"))).toBe(
      "req-id-12345678",
    );
  });

  it("is undefined for an ApiError without an id (admin, officer, anonymous)", () => {
    expect(requestIdOf(new ApiError(401, "Email অথবা Password সঠিক নয়।"))).toBeUndefined();
    expect(requestIdOf(new ApiError(500, "x", ""))).toBeUndefined();
  });

  it("reads a kept requestId field of a re-thrown error object (error pages)", () => {
    expect(requestIdOf({ message: "x", requestId: "req-id-87654321" })).toBe("req-id-87654321");
    expect(requestIdOf({ message: "x", requestId: 42 })).toBeUndefined();
  });

  it("is undefined for anything else", () => {
    expect(requestIdOf(new Error("x"))).toBeUndefined();
    expect(requestIdOf(null)).toBeUndefined();
    expect(requestIdOf("x")).toBeUndefined();
  });
});
