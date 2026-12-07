import assert from "node:assert/strict";
import test from "node:test";
import { getWorkspaceAccess } from "./workspace-access";

test("platform owner gets free access to their own non-suspended workspace", () => {
  assert.deepEqual(
    getWorkspaceAccess({
      isSuspended: false,
      isPlatformAdmin: true,
      subscriptionStatus: null,
    }),
    {
      isPaid: false,
      isOwnerAccess: true,
      hasWorkspaceAccess: true,
    },
  );
});

test("suspension blocks free owner access", () => {
  assert.deepEqual(
    getWorkspaceAccess({
      isSuspended: true,
      isPlatformAdmin: true,
      subscriptionStatus: null,
    }),
    {
      isPaid: false,
      isOwnerAccess: false,
      hasWorkspaceAccess: false,
    },
  );
  assert.equal(
    getWorkspaceAccess({
      isSuspended: true,
      isPlatformAdmin: true,
      subscriptionStatus: "active",
    }).hasWorkspaceAccess,
    false,
  );
});

test("owner with an active subscription remains billed and can manage it", () => {
  assert.deepEqual(
    getWorkspaceAccess({
      isSuspended: false,
      isPlatformAdmin: true,
      subscriptionStatus: "active",
    }),
    {
      isPaid: true,
      isOwnerAccess: false,
      hasWorkspaceAccess: true,
    },
  );
});

test("customer workspace access still requires an active or trialing subscription", () => {
  assert.equal(
    getWorkspaceAccess({
      isSuspended: false,
      isPlatformAdmin: false,
      subscriptionStatus: "past_due",
    }).hasWorkspaceAccess,
    false,
  );
  assert.equal(
    getWorkspaceAccess({
      isSuspended: false,
      isPlatformAdmin: false,
      subscriptionStatus: "trialing",
    }).hasWorkspaceAccess,
    true,
  );
});
