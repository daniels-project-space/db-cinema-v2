import styles from "./IosNotificationSteps.module.css";

export function IosNotificationSteps({ admin = false }: { admin?: boolean }) {
  return <div className={styles.guide}>
    <h3>Set up iPhone alerts</h3>
    <p>Web push needs iOS/iPadOS 16.4 or later. Add DB Cinema to your Home Screen, then enable alerts.</p>
    <ol>
      <li><span className={styles.icon} aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7"><path d="M12 15V3m-4 4 4-4 4 4M5 12v7a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-7"/></svg></span><span>In <strong>Safari</strong>, tap <strong>Share</strong>. If it’s hidden, open <strong>Page Menu</strong> or <strong>•••</strong> first.</span></li>
      <li><span className={styles.icon} aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7"><rect x="4" y="4" width="16" height="16" rx="3"/><path d="M12 8v8M8 12h8"/></svg></span><span>Choose <strong>Add to Home Screen</strong>.</span></li>
      <li><span className={styles.number} aria-hidden="true">3</span><span>If shown, enable <strong>Open as Web App</strong>, then tap <strong>Add</strong>.</span></li>
      <li><span className={styles.number} aria-hidden="true">4</span><span>Open <strong>DB Cinema</strong> from your Home Screen. {admin ? <>Open admin and tap <strong>Phone alerts</strong>.</> : <>Sign in, open Messages and tap the <strong>bell</strong>. Choose <strong>Enable notifications</strong>, or turn on <strong>Chat replies</strong> if already connected.</>} Tap <strong>Allow</strong> if asked.</span></li>
    </ol>
    <details className={styles.help}><summary>Can’t find Add to Home Screen?</summary><p>Scroll to <strong>Edit Actions</strong> and add it to the Share menu.</p></details>
  </div>;
}
