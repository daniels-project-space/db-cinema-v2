type PendingMessage = { id?: string; pending?: boolean; pendingRequestId?: string };

export function reconcileGafferPendingMessage<T extends PendingMessage>(messages: T[], requestId: string, messageId: string): T[] {
  const saved = messages.some(message => message.id === messageId && !message.pending);
  return messages.flatMap(message => {
    if (!message.pending || message.pendingRequestId !== requestId) return [message];
    if (saved) return [];
    return [{ ...message, id: messageId, pending: false, pendingRequestId: undefined }];
  });
}
