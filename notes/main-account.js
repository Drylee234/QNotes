// Q-notes — the main page's account bits (courses.html):
//   • signed out: a "Your notes, everywhere" card at the top with Continue
//     with Google (Google's own button look) or email + password (opens
//     Settings › Account & sync). "Not now" hides it (lnSignInCardHidden;
//     Settings › Account & sync still has it all).
//   • signed in: a small account chip at the right of the top bar
//     (initial, name, green dot = synced lately); click → Settings › Account.
// The Google sign-in itself is the same as Settings' (background.js picks up
// the token from <server>/auth/done).

(() => {
  if (!globalThis.chrome?.storage?.local) return;
  const HOME_SERVER = "https://lazy-notes-c07b.onrender.com";
  const card = document.getElementById("signin-card");
  const bar = document.querySelector(".topbar");
  if (!card || !bar) return;

  const G_LOGO = `<svg width="20" height="20" viewBox="0 0 48 48" aria-hidden="true"><path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"/><path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"/><path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"/><path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"/></svg>`;

  card.innerHTML = `
    <div class="si-text">
      <h2>Your notes, everywhere</h2>
      <p>Sign in once and Q-notes does the rest. Your notes stay on this computer too.</p>
      <ul class="si-perks">
        <li><span class="si-ic" aria-hidden="true">📱</span><span><b>On your phone</b><small>Read your notes and PDFs anywhere</small></span></li>
        <li><span class="si-ic" aria-hidden="true">✨</span><span><b>AI help</b><small>Explain, quiz and summarise</small></span></li>
        <li><span class="si-ic" aria-hidden="true">📁</span><span><b>Google Drive</b><small>Your lecture folders, listed here</small></span></li>
      </ul>
      <div class="si-actions">
        <button type="button" class="gsi-btn" hidden>${G_LOGO}<span>Continue with Google</span></button>
        <button type="button" class="si-email">Use email and password</button>
        <button type="button" class="si-later" title="Hide this card (Settings › Account & sync still has it)">Not now</button>
      </div>
      <div class="si-status" role="status"></div>
    </div>
    <div class="si-art" aria-hidden="true">
      <div class="si-lap"><i></i><i></i><i></i></div>
      <div class="si-phone"><i></i></div>
      <div class="si-folder">📁</div>
      <div class="si-spark">✨</div>
    </div>`;

  const gBtn = card.querySelector(".gsi-btn");
  const status = card.querySelector(".si-status");
  const serverUrl = async () => String((await chrome.storage.local.get("lnSyncUrl")).lnSyncUrl || HOME_SERVER).replace(/\/+$/, "");

  // Settings › Account & sync, opened and in view.
  function openAccount() {
    document.getElementById("open-settings")?.click();
    const dlg = document.querySelector(".settings-dialog");
    const acc = dlg?.querySelector(".set-account")?.closest("details");
    if (acc) { acc.open = true; setTimeout(() => acc.scrollIntoView({ block: "start", behavior: "smooth" }), 50); }
  }

  gBtn.addEventListener("click", async () => {
    status.textContent = "Finish signing in with Google in the new tab…";
    chrome.tabs.create({ url: `${await serverUrl()}/auth/google?from=ext` });
  });
  card.querySelector(".si-email").addEventListener("click", openAccount);
  card.querySelector(".si-later").addEventListener("click", () => chrome.storage.local.set({ lnSignInCardHidden: true }));

  // Google button only when the server has Google set up.
  (async () => {
    try {
      const r = await fetch(`${await serverUrl()}/api/signup-info`);
      const j = await r.json();
      gBtn.hidden = !j?.google;
    } catch (_) { gBtn.hidden = true; }
    if (gBtn.hidden) card.querySelector(".si-email").classList.add("si-primary");
  })();

  // ── Account chip ──
  const chip = document.createElement("button");
  chip.type = "button";
  chip.className = "acc-chip";
  chip.hidden = true;
  chip.addEventListener("click", openAccount);
  bar.appendChild(chip);

  async function render() {
    const { lnSyncKey, lnSyncUser, lnSyncState: st = {}, lnSignInCardHidden } =
      await chrome.storage.local.get(["lnSyncKey", "lnSyncUser", "lnSyncState", "lnSignInCardHidden"]);
    const signedIn = !!lnSyncKey;
    card.hidden = signedIn || lnSignInCardHidden === true;
    if (signedIn) status.textContent = "";
    chip.hidden = !signedIn;
    if (signedIn) {
      const name = String(lnSyncUser || "you");
      const ok = st.lastOkAt && !st.lastError;
      chip.replaceChildren();
      const av = document.createElement("span");
      av.className = "acc-av";
      av.textContent = name.trim().charAt(0).toUpperCase() || "?";
      const nm = document.createElement("span");
      nm.className = "acc-name";
      nm.textContent = name;
      const dot = document.createElement("span");
      dot.className = `acc-dot ${ok ? "ok" : st.lastError ? "bad" : ""}`;
      chip.append(av, nm, dot);
      chip.title = ok ? `Signed in as ${name} · synced` : st.lastError ? `Signed in as ${name} · ${st.lastError}` : `Signed in as ${name}`;
    }
  }
  chrome.storage.onChanged.addListener((c, area) => {
    if (area === "local" && (c.lnSyncKey || c.lnSyncUser || c.lnSyncState || c.lnSignInCardHidden)) render();
  });
  render();
})();
