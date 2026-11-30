export function canSwitchRenterConversation() {
  const unsaved = { blocked: false, attachmentsOnly: true };
  window.dispatchEvent(new CustomEvent("dbc:check-unsaved-chat", { detail: unsaved }));
  if (!unsaved.blocked) {
    window.dispatchEvent(new Event("dbc:chat-scope-changing"));
    return true;
  }
  window.dispatchEvent(new Event("dbc:chat-switch-blocked"));
  return false;
}
