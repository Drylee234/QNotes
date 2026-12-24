// Q-notes — the main page's sign-in card (courses.html), while signed out:
// "Your notes, everywhere", with Continue with Google (Google's own button
// look) or email + password (the user menu's login card). "Not now" hides it
// (lnSignInCardHidden); Log in stays in the top corner (shared/user-menu.js).
// The Google sign-in itself is the same as Settings' (background.js picks up
// the token from <server>/auth/done).

(() => {
  if (!globalThis.chrome?.storage?.local) return;
  const HOME_SERVER = "https://lazy-notes-c07b.onrender.com";
  const card = document.getElementById("signin-card");
  if (!card) return;

  const { G_LOGO } = LnUserMenu;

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
        <button type="button" class="si-later" title="Hide this card (Log in stays in the top corner)">Not now</button>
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

  gBtn.addEventListener("click", async () => {
    status.textContent = "Finish signing in with Google in the new tab…";
    chrome.tabs.create({ url: `${await serverUrl()}/auth/google?from=ext` });
  });
  card.querySelector(".si-email").addEventListener("click", () => LnUserMenu.openLogin());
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

  async function render() {
    const { lnSyncKey, lnSignInCardHidden } = await chrome.storage.local.get(["lnSyncKey", "lnSignInCardHidden"]);
    card.hidden = !!lnSyncKey || lnSignInCardHidden === true;
    if (lnSyncKey) status.textContent = "";
  }
  chrome.storage.onChanged.addListener((c, area) => {
    if (area === "local" && (c.lnSyncKey || c.lnSignInCardHidden)) render();
  });
  render();
})();
