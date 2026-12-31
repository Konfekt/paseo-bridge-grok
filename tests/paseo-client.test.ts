import { expect, test } from "vitest";
import { paseoHostTarget } from "../src/paseo-client.js";

test("connects through the owner endpoint", () => {
  expect(paseoHostTarget({ ownerEndpoint: "/run/p.sock" })).toBe("unix:///run/p.sock");
  expect(paseoHostTarget({})).toBeNull();
});
