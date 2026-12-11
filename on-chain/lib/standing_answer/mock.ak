//// Fixtures for tests: a question, its terms, and transactions around it.

use aiken/interval
use cardano/address.{Address, VerificationKey}
use cardano/assets.{add, from_asset, from_lovelace}
use cardano/transaction.{
  InlineDatum, Input, NoDatum, Output, OutputReference, Spend, Transaction,
  placeholder,
}
use contracts_library/dao/locks.{Lock}
use contracts_library/dao/types as dao
use contracts_library/dao/utils.{token_name_from_ref}
use contracts_library/settings/types as settings_types
use standing_answer/types.{
  Action, AnswerDatum, AnswerSettings, Answered, Court, Dispute, Disputed,
  Expire, Expired, Final, FinaliseByCourt, No, Open, Question, State, Terms,
  Unchallenged, Verdict, Void, Yes,
}

pub const policy = #"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"

pub const settings_policy =
  #"bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"

pub const settings_token = "answer settings"

pub const proposal_policy =
  #"cccccccccccccccccccccccccccccccccccccccccccccccccccccccc"

pub const event_time = 1_000_000_000

pub const answer_by = 1_086_400_000
pub const cancel_by = 900_000_000

pub const window = 3_600_000

pub const bond = 10_000_000

pub const reward = 100_000_000

pub const record_ada = 6_000_000

pub const fee = 2_000_000

pub fn key_address(byte: ByteArray) -> Address {
  address.from_verification_key(byte)
}

pub fn requester() -> Address {
  key_address(#"01010101010101010101010101010101010101010101010101010101")
}

pub fn answerer() -> Address {
  key_address(#"02020202020202020202020202020202020202020202020202020202")
}

pub fn other_person() -> Address {
  key_address(#"03030303030303030303030303030303030303030303030303030303")
}

pub fn fee_address() -> Address {
  key_address(#"04040404040404040404040404040404040404040404040404040404")
}

pub fn sink_address() -> Address {
  key_address(#"05050505050505050505050505050505050505050505050505050505")
}

pub fn script_address() -> Address {
  address.from_script(policy)
}

pub fn ref(index: Int) -> OutputReference {
  OutputReference {
    transaction_id: #"0000000000000000000000000000000000000000000000000000000000000000",
    output_index: index,
  }
}

/// The input a question is created from.
pub fn seed_ref() -> OutputReference {
  ref(0)
}

/// Where the question UTxO sits when it is spent.
pub fn question_ref() -> OutputReference {
  ref(1)
}

pub fn name() -> ByteArray {
  token_name_from_ref(seed_ref())
}

pub fn terms() -> Terms {
  Terms {
    answer_window: window,
    bond,
    fee_bps: 200,
    fee_address: fee_address(),
    effect_yes: #"e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1",
    effect_no: #"e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2",
    effect_void: #"e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3",
    max_court: 7_200_000,
    sink_address: sink_address(),
    max_bet_per_bond_bps: 5000,
    record_ada,
  }
}

pub fn question() -> Question {
  Question {
    text: "Will the ADA/USD price be above 0.50 at 12:00 UTC on 2026-12-20?",
    source: "https://example.org/prices/ada-usd",
    event_time,
    void_rule: "Void if the source shows no price for that minute",
    requester: requester(),
    reward,
    answer_by,
    cancel_by,
  }
}

pub fn datum_in(state: State) -> AnswerDatum {
  AnswerDatum { question: question(), terms: terms(), state }
}

pub fn open_datum() -> AnswerDatum {
  datum_in(Open)
}

/// An answer given at `at` (the upper bound of the answering transaction).
pub fn answered_datum(at: Int) -> AnswerDatum {
  datum_in(
    Answered {
      answer: Yes,
      answerer: answerer(),
      at,
      evidence_url: "https://example.org/evidence/1",
    },
  )
}

pub fn final_datum() -> AnswerDatum {
  datum_in(
    Final {
      answer: Yes,
      evidence_url: "https://example.org/evidence/1",
      how: Unchallenged,
    },
  )
}

/// A question UTxO output holding the question token and `lovelace`.
pub fn question_output(datum: AnswerDatum, lovelace: Int) -> Output {
  Output {
    address: script_address(),
    value: from_lovelace(lovelace) |> add(policy, name(), 1),
    datum: InlineDatum(datum),
    reference_script: None,
  }
}

pub fn question_input(
  output_ref: OutputReference,
  datum: AnswerDatum,
  lovelace: Int,
) -> Input {
  Input {
    output_reference: output_ref,
    output: question_output(datum, lovelace),
  }
}

pub fn plain_input(output_ref: OutputReference) -> Input {
  Input {
    output_reference: output_ref,
    output: Output {
      address: key_address(
        #"07070707070707070707070707070707070707070707070707070707",
      ),
      value: from_lovelace(50_000_000),
      datum: NoDatum,
      reference_script: None,
    },
  }
}

pub fn settings_input() -> Input {
  let current: Data = AnswerSettings { terms: terms() }
  Input {
    output_reference: ref(9),
    output: Output {
      address: address.from_script(settings_policy),
      value: from_lovelace(2_000_000)
        |> add(settings_policy, settings_token, 1),
      datum: InlineDatum(
        settings_types.SettingsDatum { current, next: None, next_apply: None },
      ),
      reference_script: None,
    },
  }
}

/// A payout output, tagged with the question token name as inline datum.
pub fn payout(to: Address, lovelace: Int) -> Output {
  Output {
    address: to,
    value: from_lovelace(lovelace),
    datum: InlineDatum(name()),
    reference_script: None,
  }
}

pub fn with_tag(output: Output, tag: ByteArray) -> Output {
  Output { ..output, datum: InlineDatum(tag) }
}

/// A valid transaction creating the question.
pub fn ask_tx() -> Transaction {
  Transaction {
    ..placeholder,
    inputs: [plain_input(seed_ref())],
    reference_inputs: [settings_input()],
    outputs: [question_output(open_datum(), reward + record_ada)],
    mint: from_asset(policy, name(), 1),
  }
}

/// The state of a transaction answering at the given time range, spending a
/// question whose datum and lovelace are given.
pub fn spending(
  datum: AnswerDatum,
  lovelace: Int,
  lower: Int,
  upper: Int,
) -> Transaction {
  Transaction {
    ..placeholder,
    inputs: [question_input(question_ref(), datum, lovelace)],
    validity_range: interval.between(lower, upper),
  }
}

/// A valid transaction answering the open question.
pub fn answer_tx() -> Transaction {
  let upper = event_time + 600_000
  Transaction {
    ..spending(open_datum(), reward + record_ada, event_time + 1000, upper),
    outputs: [
      question_output(answered_datum(upper), reward + record_ada + bond),
    ],
  }
}

/// The moment an answer given at `answered_datum(at)` stops being disputable.
pub fn answered_at() -> Int {
  event_time + 600_000
}

/// A valid transaction settling an unchallenged answer.
pub fn finalise_tx() -> Transaction {
  let lovelace = reward + record_ada + bond
  Transaction {
    ..spending(
      answered_datum(answered_at()),
      lovelace,
      answered_at() + window,
      answered_at() + window + 600_000,
    ),
    outputs: [
      question_output(final_datum(), record_ada),
      payout(answerer(), bond + reward - fee),
      payout(fee_address(), fee),
    ],
  }
}

/// Settings holding the given terms.
pub fn settings_input_with(terms: Terms) -> Input {
  let current: Data = AnswerSettings { terms }
  Input {
    output_reference: ref(9),
    output: Output {
      address: address.from_script(settings_policy),
      value: from_lovelace(2_000_000)
        |> add(settings_policy, settings_token, 1),
      datum: InlineDatum(
        settings_types.SettingsDatum { current, next: None, next_apply: None },
      ),
      reference_script: None,
    },
  }
}

// ------------------------------------------------------------------- court

/// Where the stake position that creates the poll sits; the poll's token name
/// is derived from it.
pub fn stake_ref() -> OutputReference {
  ref(5)
}

pub fn proposal_id() -> ByteArray {
  token_name_from_ref(stake_ref())
}

pub const draft_length = 2_000_000

pub const voting_length = 2_000_000

pub const tally_length = 1_000_000

pub fn proposal_address() -> Address {
  address.from_script(proposal_policy)
}

/// An address of some other script, never the court's.
pub fn imposter_address() -> Address {
  address.from_script(
    #"abababababababababababababababababababababababababababab",
  )
}

pub fn proposal_ref() -> OutputReference {
  ref(3)
}

pub fn effect_of(verdict: Verdict) -> ByteArray {
  when verdict is {
    Yes -> terms().effect_yes
    No -> terms().effect_no
    Void -> terms().effect_void
  }
}

pub fn results() -> List<ByteArray> {
  [terms().effect_yes, terms().effect_no, terms().effect_void]
}

/// The poll as the court's proposal script creates it for a dispute.
pub fn proposal_datum(status: dao.ProposalStatus) -> dao.ProposalDatum {
  dao.ProposalDatum {
    thresholds: dao.ProposalThresholds {
      create: 100,
      cosign: 50,
      accept: 100,
      vote: 50,
      execute: 150,
    },
    timing_config: dao.ProposalTimingConfig {
      draft_length,
      voting_length,
      tally_length,
    },
    start_time: answered_at() + 10_000,
    status,
    results: results(),
  }
}

pub fn draft_datum() -> dao.ProposalDatum {
  proposal_datum(dao.Draft { cosigning_stake: 100 })
}

pub fn proposal_output(datum: dao.ProposalDatum) -> Output {
  Output {
    address: proposal_address(),
    value: from_lovelace(2_000_000) |> add(proposal_policy, proposal_id(), 1),
    datum: InlineDatum(datum),
    reference_script: None,
  }
}

pub fn disputed_datum() -> AnswerDatum {
  datum_in(
    Disputed {
      answer: Yes,
      answerer: answerer(),
      disputer: other_person(),
      at: answered_at(),
      evidence_url: "https://example.org/evidence/1",
      proposal_id: proposal_id(),
    },
  )
}

pub const stake_hash =
  #"5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a"

pub const vote_hash =
  #"7b7b7b7b7b7b7b7b7b7b7b7b7b7b7b7b7b7b7b7b7b7b7b7b7b7b7b7b"

pub const gov_policy =
  #"22222222222222222222222222222222222222222222222222222222"

pub const gov_name = "tCOURT"

pub const stake_owner =
  #"03030303030303030303030303030303030303030303030303030303"

/// The court's settings as the proposal and stake scripts read them.
pub fn dao_settings() -> dao.DaoSettings {
  let d = draft_datum()
  dao.DaoSettings {
    thresholds: d.thresholds,
    timings: d.timing_config,
    stake_validator: stake_hash,
    proposal_validator: proposal_policy,
    vote_validator: vote_hash,
  }
}

pub fn stake_datum(locks: List<Lock>) -> dao.StakePositionDatum {
  dao.StakePositionDatum {
    owner: VerificationKey(stake_owner),
    delegatee: None,
    locks,
  }
}

pub fn stake_output(locks: List<Lock>) -> Output {
  Output {
    address: address.from_script(stake_hash),
    value: from_lovelace(2_000_000)
      |> add(stake_hash, "S", 1)
      |> add(gov_policy, gov_name, 100),
    datum: InlineDatum(stake_datum(locks)),
    reference_script: None,
  }
}

/// The moment the dispute lands: the poll starts at the upper bound of the
/// validity range, as the court's proposal script demands.
pub fn dispute_upper() -> Int {
  answered_at() + 10_000
}

/// A valid transaction challenging the answer: one more bond, a freshly
/// minted poll next to the question, and the disputer's stake position that
/// creates the poll and is locked to it.
pub fn dispute_tx() -> Transaction {
  dispute_tx_at(dispute_upper())
}

/// The same challenge, landing at `upper` (the end of its validity range).
pub fn dispute_tx_at(upper: Int) -> Transaction {
  let at = answered_at()
  Transaction {
    ..spending(answered_datum(at), reward + record_ada + bond, at + 1000, upper),
    inputs: [
      question_input(
        question_ref(),
        answered_datum(at),
        reward + record_ada + bond,
      ),
      Input { output_reference: stake_ref(), output: stake_output([]) },
    ],
    mint: from_asset(proposal_policy, proposal_id(), 1),
    extra_signatories: [stake_owner],
    redeemers: [
      Pair(Spend(question_ref()), action_data(Dispute)),
      Pair(
        Spend(stake_ref()),
        {
          let r: Data = dao.CreateProposal
          r
        },
      ),
    ],
    outputs: [
      question_output(disputed_datum(), reward + record_ada + 2 * bond),
      proposal_output(dao.ProposalDatum { ..draft_datum(), start_time: upper }),
      stake_output(
        [
          Lock {
            proposal_id: proposal_id(),
            unlock_time: upper + draft_length,
            stake: 100,
          },
        ],
      ),
    ],
  }
}

/// A poll UTxO holding the token `id`, at `address`.
pub fn poll_at(
  address: Address,
  id: ByteArray,
  datum: dao.ProposalDatum,
) -> Input {
  Input {
    output_reference: proposal_ref(),
    output: Output {
      address,
      value: from_lovelace(2_000_000) |> add(proposal_policy, id, 1),
      datum: InlineDatum(datum),
      reference_script: None,
    },
  }
}

pub fn as_data(closing: dao.ProposalRedeemer) -> Data {
  let data: Data = closing
  data
}

pub fn action_data(action: Action) -> Data {
  let data: Data = action
  data
}

/// A poll whose voting is over: 200 votes for the first option.
pub fn tally_datum() -> dao.ProposalDatum {
  proposal_datum(dao.Tally { votes: [200, 0, 0] })
}

/// A poll whose voting is over and that `verdict` won.
pub fn tally_for(verdict: Verdict) -> dao.ProposalDatum {
  proposal_datum(
    dao.Tally {
      votes: when verdict is {
        Yes -> [200, 0, 0]
        No -> [0, 200, 0]
        Void -> [0, 0, 200]
      },
    },
  )
}

pub fn tally_poll() -> Input {
  poll_at(proposal_address(), proposal_id(), tally_datum())
}

/// The question's court settles: the poll input is spent with `closing`, its
/// token is burned in the same transaction, and the question is spent with
/// `action`.
pub fn court_tx(
  closing: dao.ProposalRedeemer,
  action: Action,
  poll: Input,
  outputs: List<Output>,
) -> Transaction {
  let tally_end = tally_datum().start_time + draft_length + voting_length + tally_length
  Transaction {
    ..spending(
      disputed_datum(),
      reward + record_ada + 2 * bond,
      tally_end + 1000,
      tally_end + 600_000,
    ),
    inputs: [
      question_input(
        question_ref(),
        disputed_datum(),
        reward + record_ada + 2 * bond,
      ),
      poll,
    ],
    mint: from_asset(proposal_policy, proposal_id(), -1),
    redeemers: [
      Pair(Spend(proposal_ref()), as_data(closing)),
      Pair(Spend(question_ref()), action_data(action)),
    ],
    outputs,
  }
}

pub fn court_final(verdict: Verdict) -> AnswerDatum {
  datum_in(
    Final {
      answer: verdict,
      evidence_url: "https://example.org/evidence/1",
      how: Court,
    },
  )
}

pub fn expired_final() -> AnswerDatum {
  datum_in(
    Final {
      answer: Void,
      evidence_url: "https://example.org/evidence/1",
      how: Expired,
    },
  )
}

/// The outputs of a settlement where the winner of `verdict` is paid.
pub fn court_outputs(verdict: Verdict, winner: Address) -> List<Output> {
  [
    question_output(court_final(verdict), record_ada),
    payout(winner, 2 * bond + reward - fee),
    payout(fee_address(), fee),
  ]
}

/// A valid settlement by the court. The verdict is `verdict`, and the winner
/// (the answerer when it agrees with the answer, otherwise the disputer) is paid.
pub fn court_tx_for(verdict: Verdict) -> Transaction {
  let winner = if verdict == Yes {
    answerer()
  } else {
    other_person()
  }
  Transaction {
    ..court_tx(
      dao.EndProposal { winner: Some(effect_of(verdict)) },
      FinaliseByCourt,
      poll_at(proposal_address(), proposal_id(), tally_for(verdict)),
      court_outputs(verdict, winner),
    ),
    withdrawals: [Pair(address.Script(effect_of(verdict)), 0)],
  }
}

/// A valid settlement by the court: the verdict is Yes, so the answerer wins.
pub fn court_yes_tx() -> Transaction {
  court_tx_for(Yes)
}

pub fn expire_outputs() -> List<Output> {
  [
    question_output(expired_final(), record_ada),
    payout(sink_address(), 2 * bond),
    payout(requester(), reward),
  ]
}

/// A poll whose voting is over and that nobody won: no votes at all.
pub fn no_winner_datum() -> dao.ProposalDatum {
  proposal_datum(dao.Tally { votes: [0, 0, 0] })
}

/// A valid expiry: the poll ended with no winner, as the court's proposal
/// script accepts it.
pub fn expire_tx() -> Transaction {
  court_tx(
    dao.EndProposal { winner: None },
    Expire,
    poll_at(proposal_address(), proposal_id(), no_winner_datum()),
    expire_outputs(),
  )
}

/// The earliest time a question whose poll is gone can expire: the answer
/// window, the court's time, and the same again to settle a winning poll.
pub fn orphan_ready() -> Int {
  answered_at() + terms().answer_window + 2 * terms().max_court
}

/// A question that has no poll in sight, expired from `lower` on.
pub fn orphan_tx(lower: Int) -> Transaction {
  Transaction {
    ..spending(
      disputed_datum(),
      reward + record_ada + 2 * bond,
      lower,
      lower + 600_000,
    ),
    redeemers: [Pair(Spend(question_ref()), action_data(Expire))],
    outputs: expire_outputs(),
  }
}
