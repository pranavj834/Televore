import assert from "node:assert/strict";
import { describe, mock, test } from "node:test";
import { onRequestError } from "../instrumentation";
import { classifyError, logServerError, redact } from "./serverErrors";

const withCode = (code: string, message = "failed") =>
  Object.assign(new Error(message), { code });

// Runs something and returns what it logged.
async function captureLog(run: () => unknown): Promise<Record<string, unknown>[]> {
  const log = mock.method(console, "error", () => {});
  try {
    await run();
    return log.mock.calls.map((call) => JSON.parse(String(call.arguments[0])));
  } finally {
    log.mock.restore();
  }
}

describe("classifyError", () => {
  test("database unavailable", () => {
    for (const error of [
      withCode("ECONNREFUSED"),
      withCode("P1001"),
      withCode("57P03"),
      new Error("Connection terminated unexpectedly"),
      new Error("query failed", { cause: { kind: "DatabaseNotReachable" } }),
      Object.assign(new Error("wrapped"), {
        meta: { driverAdapterError: { cause: { originalCode: "ECONNRESET" } } },
      }),
      new AggregateError([withCode("ECONNREFUSED")]),
    ]) {
      assert.equal(classifyError(error), "unavailable", error.message);
    }
  });

  test("timeouts", () => {
    for (const error of [
      withCode("57014"),
      new Error("Query read timeout"),
      new Error("timeout exceeded when trying to connect"),
      new Error("Connection terminated due to connection timeout"),
    ]) {
      assert.equal(classifyError(error), "timeout", error.message);
    }
  });

  test("anything else, including values that aren't errors", () => {
    const circular: Record<string, unknown> = {};
    circular.cause = circular;
    for (const error of [new TypeError("x is undefined"), "text", null, undefined, circular]) {
      assert.equal(classifyError(error), "unexpected");
    }
  });
});

describe("logging", () => {
  test("hides passwords", () => {
    assert.equal(
      redact("at postgresql://pranav:hunter2@localhost:5432/db"),
      "at postgresql://[hidden]@localhost:5432/db",
    );
    assert.doesNotMatch(redact("password=hunter2 host=x"), /hunter2/);
    assert.doesNotMatch(redact(`{"password":"hunter2"}`), /hunter2/);
  });

  test("writes one line with what is needed for debugging", async () => {
    let reference = "";
    const [entry] = await captureLog(() => {
      ({ reference } = logServerError(withCode("ECONNREFUSED", "postgres://u:hunter2@h"), {
        where: "/shows",
      }));
    });
    assert.equal(entry.reference, reference);
    assert.equal(entry.problem, "unavailable");
    assert.equal(entry.where, "/shows");
    assert.deepEqual(entry.codes, ["ECONNREFUSED"]);
    assert.ok(entry.time && entry.stack);
    assert.doesNotMatch(JSON.stringify(entry), /hunter2/);
  });

  test("errors that pages don't handle are logged, without the search", async () => {
    process.env.NEXT_RUNTIME = "nodejs";
    const [entry] = await captureLog(() =>
      onRequestError(
        Object.assign(new Error("broken"), { digest: "123" }),
        { path: "/shows?q=private", method: "GET", headers: { cookie: "private" } },
        {
          routerKind: "App Router",
          routePath: "/shows",
          routeType: "render",
          renderSource: "react-server-components",
          revalidateReason: undefined,
        },
      ),
    );
    assert.equal(entry.digest, "123");
    assert.equal(entry.path, "/shows");
    assert.equal(entry.message, "broken");
    assert.doesNotMatch(JSON.stringify(entry), /private/);
  });
});
