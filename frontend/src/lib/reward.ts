/** The least fee the answer script accepts on a reward, in lovelace (0 is also accepted). */
export const MIN_FEE = 1_200_000n;

/**
 * The smallest reward whose fee, at the deployment's fee rate, is at least the
 * least fee. With a 2% fee that is 60 ADA. `feeBps` comes from the live terms.
 */
export const minRewardFor = (feeBps: number | null): bigint =>
  feeBps === null || feeBps <= 0 ? 2_000_000n : (MIN_FEE * 10_000n + BigInt(feeBps) - 1n) / BigInt(feeBps);

/** The fee a reward pays at `feeBps`, as the script computes it. */
export const feeOn = (reward: bigint, feeBps: number): bigint => (reward * BigInt(feeBps)) / 10_000n;

export const rewardWorks = (reward: bigint, feeBps: number): boolean => {
  const fee = feeOn(reward, feeBps);
  return fee === 0n || fee >= MIN_FEE;
};

/** What whoever the court rules for is paid: both bonds and the reward, less the fee. */
export const courtWinnings = (bond: bigint, reward: bigint, feeBps: number): bigint => 2n * bond + reward - feeOn(reward, feeBps);
