// Getting a short chain of signed transactions into blocks before a deadline.
//
// A node takes a transaction into its pool only when it is valid at the slot
// after the node's latest block, and a pool can drop it again. So the same
// signed bytes are handed over again every few seconds, in order, until each
// one is seen in a block or the chain's latest block passes the deadline. The
// bytes never change: a transaction built again would pick other inputs, and
// two versions of one step could both be on their way.

/** A signed transaction that can be handed to the chain again and again. */
export type Landable = { txHash: string; submit(): Promise<unknown> };

export type LandDeps = {
  /** POSIX ms of the chain's latest block. */
  tipTime(): Promise<number>;
  /** Whether the transaction is in a block. */
  seen(txHash: string): Promise<boolean>;
  sleep(ms: number): Promise<void>;
  log?(line: string): void;
};

/** A transaction in a block, with the time of the latest block when it was first seen there. */
export type Landed = { txHash: string; seenBy: number };

/** How often the same bytes are handed over again while they are not in a block. */
export const RESEND_MS = 3_000;

const message = (error: unknown) => {
  const text = String((error as { message?: unknown })?.message ?? error);
  return text.split("\n")[0]!.slice(0, 300);
};

/**
 * Hand `txs` to the chain in order, again every `everyMs`, until each is in a
 * block. Throws once the chain's latest block is at or past `by` with any of
 * them still missing: after that it can no longer count.
 */
export async function landInOrder(txs: readonly Landable[], by: number, deps: LandDeps, everyMs = RESEND_MS): Promise<Landed[]> {
  const landed = new Map<string, number>();
  const lastRefusal = new Map<string, string>();
  let lastLook = false;
  for (;;) {
    for (const tx of txs) {
      if (landed.has(tx.txHash)) continue;
      try {
        await tx.submit();
      } catch (error) {
        // refused for now: not valid yet, or it stands on one the node has not taken yet; it is handed over again
        const text = message(error);
        if (lastRefusal.get(tx.txHash) !== text) deps.log?.(`${tx.txHash.slice(0, 10)} not taken yet: ${text}`);
        lastRefusal.set(tx.txHash, text);
      }
    }
    await deps.sleep(everyMs);
    const tip = await deps.tipTime();
    for (const tx of txs) {
      if (!landed.has(tx.txHash) && (await deps.seen(tx.txHash))) landed.set(tx.txHash, tip);
    }
    if (landed.size === txs.length) return txs.map((tx) => ({ txHash: tx.txHash, seenBy: landed.get(tx.txHash)! }));
    if (tip >= by) {
      // the indexer can list a block a moment before the transactions in it: look once more
      if (!lastLook) {
        lastLook = true;
        continue;
      }
      const missing = txs.filter((tx) => !landed.has(tx.txHash)).map((tx) => tx.txHash);
      throw new Error(`not in a block before ${new Date(by).toISOString()}: ${missing.join(", ")}`);
    }
  }
}

/**
 * Wait until a transaction valid from `from` can enter a node's pool: the slot
 * after the latest block has reached it. Throws when the chain passes `by` first.
 */
export async function waitForSlot(from: number, slotMs: number, by: number, deps: Pick<LandDeps, "tipTime" | "sleep">, everyMs = 2_000): Promise<number> {
  for (;;) {
    const tip = await deps.tipTime();
    if (tip >= by) throw new Error(`the chain passed ${new Date(by).toISOString()} first`);
    if (tip + slotMs >= from) return tip;
    await deps.sleep(everyMs);
  }
}
