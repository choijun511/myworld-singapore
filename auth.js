// Cloud: Google sign-in and progress sync through Firebase, loaded only when firebase-config.js is filled in.
// Progress document: users/{uid} = { found: { <cardKey>: <ms when collected> }, name, updatedAt }.
window.Cloud = (() => {
  const SDK = 'https://www.gstatic.com/firebasejs/10.12.2/';
  const config = window.FIREBASE_CONFIG;
  let auth = null;
  let db = null;
  let user = null;
  const listeners = new Set();

  // Google refuses to sign in inside embedded browsers (WeChat, QQ, Weibo, Instagram, Facebook, TikTok…).
  const inAppBrowser = /MicroMessenger|QQ\/|Weibo|Instagram|FBAN|FBAV|Line\/|BytedanceWebview|musical_ly|Lark|DingTalk/i.test(navigator.userAgent);

  const loadScript = (src) => new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = src;
    s.onload = resolve;
    s.onerror = () => reject(new Error('could not load ' + src));
    document.head.appendChild(s);
  });

  const ready = (async () => {
    if (!config) return false;
    await loadScript(SDK + 'firebase-app-compat.js');
    await Promise.all([loadScript(SDK + 'firebase-auth-compat.js'), loadScript(SDK + 'firebase-firestore-compat.js')]);
    firebase.initializeApp(config);
    auth = firebase.auth();
    auth.useDeviceLanguage();
    db = firebase.firestore();
    await auth.getRedirectResult().catch(() => null);
    auth.onAuthStateChanged((u) => { user = u; listeners.forEach((fn) => fn(u)); });
    return true;
  })().catch((e) => { console.warn('cloud unavailable', e); return false; });

  const doc = () => db.collection('users').doc(user.uid);

  return {
    enabled: !!config,
    inAppBrowser,
    ready,
    get user() { return user; },
    onChange(fn) { listeners.add(fn); },
    async signIn() {
      if (inAppBrowser) throw Object.assign(new Error('in-app browser'), { code: 'in-app-browser' });
      if (!(await ready)) throw Object.assign(new Error('unreachable'), { code: 'unreachable' });
      const provider = new firebase.auth.GoogleAuthProvider();
      provider.setCustomParameters({ prompt: 'select_account' });
      try {
        await auth.signInWithPopup(provider);
      } catch (e) {
        // Popups are blocked in a few browsers: fall back to a full-page redirect.
        if (/popup-blocked|operation-not-supported/.test(e.code || '')) return auth.signInWithRedirect(provider);
        throw e;
      }
    },
    async signOut() { await ready; return auth.signOut(); },
    async load() {
      if (!user) return {};
      const snap = await doc().get();
      return (snap.exists && snap.data().found) || {};
    },
    // Merges into the cloud copy, so cards collected on another phone are kept.
    // replace: true overwrites it (used by "start over").
    async save(found, { replace = false } = {}) {
      if (!user) return;
      const data = { found, name: user.displayName || '', updatedAt: firebase.firestore.FieldValue.serverTimestamp() };
      await (replace ? doc().set(data) : doc().set(data, { merge: true }));
    },
  };
})();
