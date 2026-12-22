import { describe, expect, test } from "vitest";
import {
  byId,
  clusterOptions,
  defaultServices,
  deleteText,
  failedText,
  refusedText,
  restoreBody,
  serviceOptions,
  snapshotRows,
  targetWarning,
} from "./model.js";

const NOW = Date.parse("2026-12-22T12:00:00+00:00");
const cluster = (id, status, environment = "ephemeral") => ({ id, slug: id, status, environment, branch: "main" });
const database = (service_name, persistence_type = "postgres", size_bytes = 1024) => ({
  ...{ service_name, persistence_type, database: service_name, size_bytes },
});
const snapshot = {
  ...{ id: "s1", name: "nightly", description: null, is_auto: true, source_cluster_id: "gone", source_cluster_slug: "gone" },
  ...{ branch: "main", deployment_profile: "web", total_size_bytes: 2048, created_by: "sam" },
  ...{ created_at: "2026-12-20T12:00:00+00:00", services: [database("postgres"), database("keycloak")] },
};

describe("snapshotRows", () => {
  test("says that the source cluster is gone, and what an automatic one is", () => {
    const [row] = snapshotRows([snapshot], byId([cluster("gone", "destroyed")]), NOW);
    expect(row).toMatchObject({ sub: "Automatic", clusterNote: { text: "Destroyed" }, size: "2.0 KiB", created: "2d ago" });
  });

  test("says nothing about a cluster it does not know, and never shows 0 for a missing size", () => {
    const [row] = snapshotRows([{ ...snapshot, total_size_bytes: null }], new Map(), NOW);
    expect(row.clusterNote).toBeUndefined();
    expect(row.size).toBe("no data");
  });
});

test("only an active cluster can be chosen, and a destroyed one is not listed", () => {
  const options = clusterOptions([cluster("b", "failed"), cluster("a", "active"), cluster("c", "destroyed")]);
  expect(options.map((option) => [option.value, option.disabledReason])).toEqual([
    ["", undefined],
    ["a", undefined],
    ["b", "Failed"],
  ]);
});

test("a type with no restore command of its own says what it needs", () => {
  const options = serviceOptions([database("postgres"), database("cache", "redis"), { ...database("x", "redis"), database: null }]);
  const needs = "Needs a restore command in the profile";
  expect(options.map((option) => option.detail)).toEqual(["postgres", `cache. ${needs}`, needs]);
  expect(options.some((option) => option.disabledReason)).toBe(false);
});

test("a restore starts with the databases it has a command for", () => {
  expect(defaultServices([database("postgres"), database("cache", "redis"), database("shop", "mysql")])).toEqual(["postgres", "shop"]);
  expect(defaultServices()).toEqual([]);
});

test("all services are sent as null, some as their names", () => {
  expect(restoreBody(snapshot, "c1", ["postgres", "keycloak"])).toEqual({ cluster_id: "c1", services: null });
  expect(restoreBody(snapshot, "c1", ["keycloak"])).toEqual({ cluster_id: "c1", services: ["keycloak"] });
});

test("a target in production, or in another environment, is said", () => {
  const source = cluster("a", "active", "staging");
  expect(targetWarning(source, cluster("p", "active", "production"))).toBe("p is a production cluster.");
  expect(targetWarning(source, cluster("e", "active"))).toContain("from the staging environment into ephemeral");
  expect(targetWarning(source, cluster("s", "active", "staging"))).toBe("");
});

describe("a restore that did not work", () => {
  const chosen = ["postgres", "keycloak"];

  test("names what was and was not restored", () => {
    const text = failedText({ services_restored: ["postgres"], services_failed: ["keycloak"], error: null }, chosen);
    expect(text).toBe(
      "The restore failed. No running pod or no stored file was found for keycloak. Restored: postgres. Not restored: keycloak.",
    );
  });

  test("keeps the API's text, and counts the service that raised as not restored", () => {
    const text = failedText({ services_restored: [], services_failed: ["postgres"], error: "kubectl.run: exited 1" }, chosen);
    expect(text).toContain("kubectl.run: exited 1. Not restored: postgres, keycloak.");
    expect(text).toContain("If a database had started, it may be half restored.");
  });

  test("does not claim a half restore when nothing was started", () => {
    const error = "snapshot of cluster c1 failed: target cluster has no kubeconfig yet";
    const text = failedText({ services_restored: [], services_failed: [], error }, chosen);
    expect(text).not.toContain("database that failed");
    expect(text).toContain("If a database had started");
  });

  test("says that the result is not known after a 503, and not after a 400", () => {
    expect(refusedText({ status: 400, message: "Target profile 'x'" }, "dev")).toBe("Target profile 'x'");
    expect(refusedText({ status: 503, message: "cluster c unreachable" }, "dev")).toContain("cannot tell");
    expect(refusedText({ status: 409, message: "cannot restore into cluster c" }, "dev")).toBe("cannot restore into cluster c");
    expect(refusedText({ message: "Failed to fetch" }, "dev")).toContain("check the data in dev");
  });
});

test("deleting says that a snapshot in use is kept", () => {
  expect(deleteText(snapshot, cluster("gone", "active"))).toContain("You cannot delete it while a restore or a deployment uses it.");
});

test("deleting the last copy of a destroyed cluster says so", () => {
  expect(deleteText(snapshot, cluster("gone", "destroyed"))).toContain("may be the only copy");
  expect(deleteText(snapshot, cluster("gone", "active"))).not.toContain("only copy");
});
