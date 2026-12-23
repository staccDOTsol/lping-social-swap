// A provider can miss its first popup. End the site's attempt even if that
// provider resolves much later. Only the winning result can establish access.
export async function waitForWallet<T>(request: Promise<T>, timeoutMs = 30_000): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(new WalletTimeout("Connection timed out · Close any pending prompt, open your wallet and reconnect."));
    }, timeoutMs);
  });
  try {
    return await Promise.race([request, deadline]);
  } finally {
    clearTimeout(timer);
  }
}

// A cold extension may drop the first read. Never retry an access request.
export async function checkWalletReady(getStatus: () => Promise<unknown>, firstMs = 500, retryMs = 1500) {
  try {
    await waitForWallet(getStatus(), firstMs);
  } catch (error) {
    if (error instanceof WalletTimeout) {
      try { await waitForWallet(getStatus(), retryMs); return; } catch { /* show recovery below */ }
    }
    throw new Error("Open Savings Wallet and reconnect. No access requested.");
  }
}

class WalletTimeout extends Error {}
