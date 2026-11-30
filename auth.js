// Cloud: Google sign-in and progress sync through Firebase, loaded only when firebase-config.js is filled in.
// Progress document: users/{uid} = { found: { <cardKey>: <ms when collected> }, updatedAt }.
window.Cloud = (() => {
  const SDK = 'https://www.gstatic.com/firebasejs/10.12.2/';
  const config = window.FIREBASE_CONFIG;
  let auth = null;
  let db = null;
  let user = null;
  const listeners = new Set();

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
    db = firebase.firestore();
    await auth.getRedirectResult().catch(() => null);
    auth.onAuthStateChanged((u) => { user = u; listeners.forEach((fn) => fn(u)); });
    return true;
  })().catch((e) => { console.warn('cloud unavailable', e); return false; });

  return {
    enabled: !!config,
    ready,
    get user() { return user; },
    onChange(fn) { listeners.add(fn); },
    async signIn() {
      await ready;
      const provider = new firebase.auth.GoogleAuthProvider();
      try {
        await auth.signInWithPopup(provider);
      } catch (e) {
        // Popups are blocked in some in-app and mobile browsers: fall back to a full-page redirect.
        if (/popup-blocked|operation-not-supported|popup-closed-by-browser/.test(e.code || '')) return auth.signInWithRedirect(provider);
        throw e;
      }
    },
    async signOut() { await ready; return auth.signOut(); },
    async load() {
      if (!user) return {};
      const snap = await db.collection('users').doc(user.uid).get();
      return (snap.exists && snap.data().found) || {};
    },
    async save(found) {
      if (!user) return;
      await db.collection('users').doc(user.uid).set({ found, updatedAt: firebase.firestore.FieldValue.serverTimestamp() });
    },
  };
})();
