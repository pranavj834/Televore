// Tells this browser's other tabs that someone signed in or out, or changed
// their name, so that none keeps showing what's no longer true. The message says only
// that something changed: each tab then asks the server who is signed in.

const CHANNEL = "afterwatch:session";
const thisTab = Math.random();

export function announceSessionChange() {
  try {
    const channel = new BroadcastChannel(CHANNEL);
    channel.postMessage(thisTab);
    channel.close();
  } catch {
    // Very old browsers: the tabs find out when they're next looked at.
  }
}

// Calls `react` when another tab announces a change. Returns how to stop.
export function onSessionChange(react: () => void): () => void {
  try {
    const channel = new BroadcastChannel(CHANNEL);
    channel.onmessage = (event) => {
      if (event.data !== thisTab) react();
    };
    return () => channel.close();
  } catch {
    return () => {};
  }
}
