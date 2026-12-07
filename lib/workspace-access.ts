export function getWorkspaceAccess({
  isSuspended,
  isPlatformAdmin,
  subscriptionStatus,
}: {
  isSuspended: boolean;
  isPlatformAdmin: boolean;
  subscriptionStatus: string | null | undefined;
}) {
  const isPaid =
    !isSuspended &&
    (subscriptionStatus === "active" || subscriptionStatus === "trialing");
  const isOwnerAccess = !isSuspended && isPlatformAdmin && !isPaid;

  return {
    isPaid,
    isOwnerAccess,
    hasWorkspaceAccess: isPaid || isOwnerAccess,
  };
}
