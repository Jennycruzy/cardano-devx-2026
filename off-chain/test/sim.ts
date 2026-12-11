import {
  type BuiltTx,
  CachedFetcher,
  customNetwork,
  DEFAULT_PROTOCOL_PARAMETERS,
  DEFAULT_V1_COST_MODEL_LIST,
  DEFAULT_V2_COST_MODEL_LIST,
  DEFAULT_V3_COST_MODEL_LIST,
  type IFetcher,
  type ISubmitter,
  MeshWallet,
  resolveTxHash,
  toMeshUtxo,
  TxBuilder,
  type UTxO,
} from "@meshsdk/core";

// A chain in memory. Scripts really run (the builder evaluates them), so a
// transaction that builds here is accepted by the validators; what it does
// not model is the ledger around them (fees, collateral, signatures).

export const SYSTEM_START = Date.UTC(2026, 0, 1);


export class SimChain implements IFetcher, ISubmitter {
  clock = SYSTEM_START + 5_000_000;
  private readonly all = new Map<string, UTxO>();
  private readonly spent = new Set<string>();
  private readonly applied = new Set<string>();
  private readonly pending = new Map<string, BuiltTx>();
  private funded = 0;
  /** The mints and burns of each unit, oldest first, as an indexer's asset history lists them. */
  private readonly history = new Map<string, { tx_hash: string; action: "minted" | "burned"; amount: string }[]>();
  /** When set, history lookups fail (as an indexer outage would). */
  historyDown = false;
  readonly log: { txHash: string; step: string; size: number; fee: bigint; mem: bigint; steps: bigint }[] = [];

  readonly netConfig = customNetwork({
    networkId: 0,
    systemStart: SYSTEM_START,
    slotLengthMs: 1000,
    epochLength: 432_000,
  });

  /** A builder wired to this chain, with the default parameters. */
  builder(): TxBuilder {
    return new TxBuilder({
      network: this.netConfig,
      provider: this as never,
      params: { ...DEFAULT_PROTOCOL_PARAMETERS, coinsPerUtxoSize: 4310 } as never,
      costModels: [DEFAULT_V1_COST_MODEL_LIST, DEFAULT_V2_COST_MODEL_LIST, DEFAULT_V3_COST_MODEL_LIST],
    });
  }

  /** A fresh wallet on this chain. */
  wallet(): MeshWallet {
    const brewed = MeshWallet.brew();
    const words = Array.isArray(brewed) ? brewed : String(brewed).split(" ");
    return new MeshWallet({
      networkId: 0,
      fetcher: this,
      submitter: this,
      key: { type: "mnemonic", words },
    });
  }

  /** Give `address` an output of each amount (lovelace). */
  fund(address: string, ...amounts: bigint[]): void {
    const txHash = (++this.funded).toString(16).padStart(64, "0");
    amounts.forEach((lovelace, outputIndex) => {
      this.add({
        input: { txHash, outputIndex },
        output: { address, amount: [{ unit: "lovelace", quantity: lovelace.toString() }] },
      });
    });
  }

  private add(utxo: UTxO): void {
    this.all.set(`${utxo.input.txHash}#${utxo.input.outputIndex}`, utxo);
  }

  advance(ms: number): void {
    this.clock += ms;
  }

  /** Move the clock to `time` if it is later. */
  advanceTo(time: number): void {
    if (time > this.clock) this.clock = time;
  }

  get slot(): number {
    return Math.floor((this.clock - SYSTEM_START) / 1000);
  }

  /** Sign, apply to the chain, and move the clock one block on. */
  async send(built: BuiltTx, step = ""): Promise<string> {
    const v = built.validity as { invalidBefore?: number | bigint; invalidHereafter?: number | bigint } | undefined;
    if (v?.invalidBefore !== undefined && this.slot < Number(v.invalidBefore))
      throw new Error(`${step}: not valid yet (slot ${this.slot} < ${v.invalidBefore})`);
    if (v?.invalidHereafter !== undefined && this.slot >= Number(v.invalidHereafter))
      throw new Error(`${step}: validity ended (slot ${this.slot} >= ${v.invalidHereafter})`);
    this.pending.set(built.txHash, built);
    await built.sign();
    await built.submit();
    CachedFetcher.wrap(this).clearVolatile();
    this.advance(1000);
    const ex = built.exUnits as { mem: bigint | number; steps: bigint | number } | undefined;
    this.log.push({
      txHash: built.txHash,
      step,
      size: built.tx.length / 2,
      fee: BigInt(built.fee as bigint | number),
      mem: BigInt(ex?.mem ?? 0),
      steps: BigInt(ex?.steps ?? 0),
    });
    return built.txHash;
  }

  // ----- IFetcher (the parts the builder and wallet use)

  async submitTx(txHex: string): Promise<string> {
    const hash = resolveTxHash(txHex);
    if (this.applied.has(hash)) return hash;
    const built = this.pending.get(hash);
    if (built === undefined) throw new Error("the simulated chain takes only transactions it was sent");
    for (const input of built.inputs) {
      const key = `${input.txHash}#${input.outputIndex}`;
      if (this.spent.has(key)) throw new Error(`input ${key} is already spent`);
      if (!this.all.has(key)) throw new Error(`input ${key} does not exist`);
      this.spent.add(key);
    }
    const consumed = built.inputs.map((i) => this.all.get(`${i.txHash}#${i.outputIndex}`)!);
    const created = built.outputs.map((out) => toMeshUtxo(out));
    for (const out of built.outputs) this.add(toMeshUtxo(out));
    // a unit that is in the outputs more than in the inputs was minted, and in fewer, burned
    const net = new Map<string, bigint>();
    const tally = (u: UTxO, sign: bigint) => {
      for (const a of u.output.amount) {
        if (a.unit !== "lovelace") net.set(a.unit, (net.get(a.unit) ?? 0n) + sign * BigInt(a.quantity));
      }
    };
    consumed.forEach((u) => tally(u, -1n));
    created.forEach((u) => tally(u, 1n));
    for (const [unit, change] of net) {
      if (change === 0n) continue;
      const list = this.history.get(unit) ?? [];
      list.push({ tx_hash: hash, action: change > 0n ? "minted" : "burned", amount: (change < 0n ? -change : change).toString() });
      this.history.set(unit, list);
    }
    this.applied.add(hash);
    return hash;
  }

  async fetchUTxOs(hash: string, index?: number): Promise<UTxO[]> {
    const found = [...this.all.values()].filter(
      (u) => u.input.txHash === hash && (index === undefined || u.input.outputIndex === index),
    );
    return found;
  }

  async fetchAddressUTxOs(address: string, asset?: string): Promise<UTxO[]> {
    return [...this.all.entries()]
      .filter(([key, u]) => !this.spent.has(key) && u.output.address === address)
      .map(([, u]) => u)
      .filter((u) => asset === undefined || u.output.amount.some((a) => a.unit === asset));
  }

  async get(url: string): Promise<never> {
    if (url === "blocks/latest") return { time: Math.floor(this.clock / 1000), slot: this.slot } as never;
    const asset = /^assets\/([0-9a-f]+)\/history/.exec(url);
    if (asset) {
      if (this.historyDown) throw new Error("simulated chain: the history is unavailable");
      return [...(this.history.get(asset[1]!) ?? [])].reverse().slice(0, 1) as never;
    }
    throw new Error(`simulated chain: no ${url}`);
  }

  async fetchProtocolParameters(): Promise<never> {
    return DEFAULT_PROTOCOL_PARAMETERS as never;
  }
  async fetchCostModels(): Promise<number[][]> {
    return [DEFAULT_V1_COST_MODEL_LIST, DEFAULT_V2_COST_MODEL_LIST, DEFAULT_V3_COST_MODEL_LIST];
  }
  async fetchAccountInfo(): Promise<never> {
    throw new Error("unsupported");
  }
  async fetchAddressTxs(): Promise<never> {
    throw new Error("unsupported");
  }
  async fetchAssetAddresses(): Promise<never> {
    throw new Error("unsupported");
  }
  async fetchAssetMetadata(): Promise<never> {
    throw new Error("unsupported");
  }
  async fetchBlockInfo(): Promise<never> {
    throw new Error("unsupported");
  }
  async fetchCollectionAssets(): Promise<never> {
    throw new Error("unsupported");
  }
  async fetchTxInfo(): Promise<never> {
    throw new Error("unsupported");
  }
  async fetchGovernanceProposal(): Promise<never> {
    throw new Error("unsupported");
  }
}
