// Questions asked while the protocol was being tried out, about things no
// source can check. They stay on chain, but the app does not feature them.
const TEST_RUN = /^(Is the (sky|grass) (blue|green) at noon|Is this smoke run |Did the test run)/i;

export const isTestRun = (text: string) => TEST_RUN.test(text);

/** A question about something a named public source can check: a price or a block time. */
export const isRealSource = (text: string) => /CoinGecko|preprod block \d+/.test(text);
