/**
 * The SDK declares its own types so it ships with no dependencies. These
 * compile-time checks fail `bun run typecheck` if they drift from the server's
 * schemas in @holler/schema.
 */
import { expect, test } from "bun:test";
import type * as Schema from "@holler/schema";
import type * as Sdk from "../src";

type Equals<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;
const assert = <T extends true>() => true as T;
/** Flattens intersections so they compare equal to the matching object type. */
type Flat<T> = { [K in keyof T]: T[K] };

// The SDK also accepts Date objects; on the wire they're the server's ISO strings.
type SdkInputOnWire = Flat<
  Omit<Sdk.UpsertReminderInput, "dueAt" | "notifyAt"> & { dueAt?: string; notifyAt?: string[] }
>;

test("SDK types match the server's API schemas", () => {
  assert<Equals<Sdk.Reminder, Schema.Reminder>>();
  assert<Equals<Sdk.UpsertReminderResult, Schema.UpsertReminderResult>>();
  assert<Equals<Sdk.ResolveReminderResult, Schema.ResolveReminderResult>>();
  assert<Equals<Sdk.ListRemindersResult, Schema.ListRemindersResult>>();
  assert<Equals<Sdk.ApiErrorCode, Schema.ApiErrorCode>>();
  assert<Equals<Sdk.ReminderStatus, Schema.ReminderStatus>>();
  assert<Equals<SdkInputOnWire, Flat<Schema.UpsertReminderInput>>>();
  expect(true).toBe(true);
});
