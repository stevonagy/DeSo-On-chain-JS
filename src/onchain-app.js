// onchain-app.js (ESM module)
// Stored on DeSo and executed in the browser. No npm imports.
// Expects window.DesoProtocol from the launcher.

export async function init({ mountId = "onchain-root" } = {}) {
  const DP = window.DesoProtocol;
  if (!DP?.configure || !DP?.identity || !DP?.submitPost) {
    throw new Error("Missing window.DesoProtocol from launcher.");
  }

  const { configure, identity, submitPost } = DP;

  configure({
    appName: "OnChain JS Demo",
    spendingLimitOptions: {
      GlobalDESOLimit: 1 * 1e9,
      TransactionCountLimitMap: { SUBMIT_POST: 10 },
    },
  });

  const root = document.getElementById(mountId) || document.body;
  root.innerHTML = "";

  const wrap = document.createElement("div");
  wrap.style.maxWidth = "720px";
  wrap.style.margin = "24px auto";
  wrap.style.padding = "16px";
  wrap.style.border = "1px solid #ddd";
  wrap.style.borderRadius = "12px";
  wrap.style.fontFamily = "system-ui, Arial";

  const title = document.createElement("h2");
  title.textContent = "On-chain JS: Login + Post";
  title.style.margin = "0 0 12px 0";

  const status = document.createElement("div");
  status.style.margin = "0 0 12px 0";
  status.style.padding = "10px";
  status.style.background = "#f7f7f7";
  status.style.borderRadius = "10px";
  status.textContent = "Status: not logged in";

  const btnRow = document.createElement("div");
  btnRow.style.display = "flex";
  btnRow.style.gap = "8px";
  btnRow.style.flexWrap = "wrap";
  btnRow.style.marginBottom = "12px";

  const loginBtn = document.createElement("button");
  loginBtn.textContent = "Login (DeSo)";
  loginBtn.style.padding = "10px 12px";

  const logoutBtn = document.createElement("button");
  logoutBtn.textContent = "Logout";
  logoutBtn.style.padding = "10px 12px";
  logoutBtn.disabled = true;

  const postBox = document.createElement("textarea");
  postBox.placeholder = "Napiši post...";
  postBox.rows = 4;
  postBox.style.width = "100%";
  postBox.style.padding = "10px";
  postBox.style.borderRadius = "10px";
  postBox.style.border = "1px solid #ddd";
  postBox.style.marginBottom = "10px";

  const postBtn = document.createElement("button");
  postBtn.textContent = "Submit post";
  postBtn.style.padding = "10px 12px";
  postBtn.disabled = true;

  const result = document.createElement("div");
  result.style.marginTop = "12px";
  result.style.whiteSpace = "pre-wrap";

  btnRow.append(loginBtn, logoutBtn);
  wrap.append(title, status, btnRow, postBox, postBtn, result);
  root.append(wrap);

  let currentUser = null;

  identity.subscribe((state) => {
    currentUser = state?.currentUser || null;
    if (currentUser?.publicKey) {
      status.textContent = `Status: logged in\nPublicKey: ${currentUser.publicKey}`;
      logoutBtn.disabled = false;
      postBtn.disabled = false;
    } else {
      status.textContent = "Status: not logged in";
      logoutBtn.disabled = true;
      postBtn.disabled = true;
    }
  });

  loginBtn.addEventListener("click", async () => {
    result.textContent = "";
    try { await identity.login(); } catch (e) { result.textContent = "Login error: " + (e?.message || String(e)); }
  });

  logoutBtn.addEventListener("click", async () => {
    result.textContent = "";
    try { await identity.logout(); } catch (e) { result.textContent = "Logout error: " + (e?.message || String(e)); }
  });

  postBtn.addEventListener("click", async () => {
    result.textContent = "";
    const body = (postBox.value || "").trim();
    if (!body) return;
    if (!currentUser?.publicKey) { result.textContent = "Please login first."; return; }

    try {
      const has = identity.hasPermissions({ TransactionCountLimitMap: { SUBMIT_POST: 1 } });
      if (!has) await identity.requestPermissions({ TransactionCountLimitMap: { SUBMIT_POST: 1 } });

      const tx = await submitPost({
        UpdaterPublicKeyBase58Check: currentUser.publicKey,
        BodyObj: { Body: body, ImageURLs: [], VideoURLs: [] },
      });

      postBox.value = "";
      const ph =
        tx?.PostHashHex ||
        tx?.postHashHex ||
        tx?.submittedTransactionResponse?.PostHashHex ||
        tx?.submittedTransactionResponse?.PostEntryResponse?.PostHashHex ||
        tx?.SubmittedTransactionResponse?.PostHashHex ||
        tx?.SubmittedTransactionResponse?.PostEntryResponse?.PostHashHex;

      result.textContent = "Posted! PostHashHex: " + (ph || "(not returned)");
    } catch (e) {
      result.textContent = "Submit error: " + (e?.message || String(e));
    }
  });
}
