module.exports = function supplyReviewedExtensionSnapshots(load, db, operations) {
  const { extensionDecisionSnapshot } = load('shared/extensionDecisionSnapshot.ts');
  for (const operation of operations) {
    const handler = operation.handler;
    operation.handler = async (ctx, args) => handler(ctx, {
      ...args,
      expectedDecisionSnapshot: args.expectedDecisionSnapshot ?? extensionDecisionSnapshot(await db.get(args.requestId) ?? {}),
    });
  }
};
