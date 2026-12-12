//// A vault is never refunded while the court's verdict can still be recorded.

use aiken/interval
use cardano/address.{Address, Script}
use cardano/assets.{from_asset, from_lovelace}
use cardano/transaction.{
  InlineDatum, Input, Output, OutputReference, Transaction, placeholder,
}
use contracts_library/dao/proposal/spend.{validate_end_proposal}
use contracts_library/dao/types as dao
use standing_answer/bet_mock
use standing_answer/mock
use standing_answer/protection_rules
use standing_answer/protection_types.{Expire, ProtectionDatum}
use standing_answer/rules
use standing_answer/types.{Disputed, Expire as QExpire, Yes}

const vault_hash = #"cdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcd"

const locked = 40_000_000

fn vault_ref() -> OutputReference {
  mock.ref(21)
}

fn vault(deadline: Int) -> ProtectionDatum {
  ProtectionDatum {
    question_nft: mock.name(),
    funder: mock.requester(),
    beneficiary: mock.other_person(),
    pays_on: Yes,
    deadline,
  }
}

fn vault_input(d: ProtectionDatum) -> Input {
  Input {
    output_reference: vault_ref(),
    output: Output {
      address: address.from_script(vault_hash),
      value: from_lovelace(locked),
      datum: InlineDatum(d),
      reference_script: None,
    },
  }
}

fn tagged(to: Address, lovelace: Int, tag: Data) -> Output {
  Output {
    address: to,
    value: from_lovelace(lovelace),
    datum: InlineDatum(tag),
    reference_script: None,
  }
}

// A question answered at answer_by and challenged at the end of its window,
// with a court that uses all of max_court, ends its count just before the
// moment the old refund rule opened. The refund must wait until the question
// itself could expire, plus a margin.

/// The answer came at the last moment.
fn late_at() -> Int {
  mock.answer_by
}

/// The challenge came at the end of the window; the poll starts there.
fn poll_start() -> Int {
  late_at() + mock.window - 1
}

fn full_court_timing() -> dao.ProposalTimingConfig {
  // draft + voting + tally == max_court (7_200_000), as Dispute allows
  dao.ProposalTimingConfig {
    draft_length: 2_400_000,
    voting_length: 2_400_000,
    tally_length: 2_400_000,
  }
}

fn court_end() -> Int {
  mock.answer_by + mock.window + mock.terms().max_court
}

fn over() -> Int {
  mock.answer_by + mock.window + 2 * mock.terms().max_court + protection_rules.margin
}

fn late_disputed() -> types.AnswerDatum {
  bet_mock.question_in(
    Disputed {
      answer: Yes,
      answerer: mock.answerer(),
      disputer: mock.other_person(),
      at: late_at(),
      evidence_url: "https://example.org/evidence/1",
      proposal_id: mock.proposal_id(),
    },
  )
}

/// The poll after the count: Yes won with 200 >= execute 150.
fn won_poll() -> dao.ProposalDatum {
  dao.ProposalDatum {
    ..mock.proposal_datum(dao.Tally { votes: [200, 0, 0] }),
    timing_config: full_court_timing(),
    start_time: poll_start(),
  }
}

fn refund_at(lower: Int) -> Bool {
  let d = vault(1)
  let tx = Transaction {
    ..placeholder,
    inputs: [vault_input(d)],
    reference_inputs: [bet_mock.question_ref(late_disputed())],
    outputs: [tagged(mock.requester(), locked, vault_ref())],
    validity_range: interval.after(lower),
  }
  protection_rules.validate_spend(mock.policy, d, Expire, vault_ref(), tx)
}

test no_refund_right_after_the_longest_court_ends() {
  !refund_at(court_end() + 1)
}

test no_refund_until_the_question_itself_can_expire() {
  !refund_at(mock.answer_by + mock.window + 2 * mock.terms().max_court + 1)
}

test refund_after_the_margin() {
  !refund_at(over()) && refund_at(over() + 1)
}

test the_court_can_still_settle_yes_when_the_old_refund_opened() {
  // the library's EndProposal for the Yes winner is valid at the same lower
  // bound: the count ended at poll_start + max_court == over - 1
  let poll = mock.poll_at(
    mock.proposal_address(),
    mock.proposal_id(),
    won_poll(),
  )
  let tx = Transaction {
    ..placeholder,
    inputs: [poll],
    mint: from_asset(mock.proposal_policy, mock.proposal_id(), -1),
    withdrawals: [Pair(Script(mock.terms().effect_yes), 0)],
    validity_range: interval.after(court_end() + 1),
  }
  validate_end_proposal(
    Some(mock.terms().effect_yes),
    won_poll(),
    mock.proposal_ref(),
    tx,
  )
}

test the_question_itself_is_not_yet_expirable_when_the_old_refund_opened() fail {
  // the answer protocol still treats the court as live: its own orphan
  // expiry needs at + window + 2 * max_court, far later than over + 1
  orphan_expire_at(court_end() + 1)
}

test question_expires_once_its_own_grace_is_over() {
  orphan_expire_at(late_at() + mock.window + 2 * mock.terms().max_court)
}

fn orphan_expire_at(lower: Int) -> Bool {
  let lovelace = mock.reward + mock.record_ada + 2 * bet_mock.terms().bond
  let tx = Transaction {
    ..mock.spending(late_disputed(), lovelace, lower, lower + 600_000),
    outputs: [
      mock.question_output(
        types.AnswerDatum {
          ..late_disputed(),
          state: types.Final {
            answer: types.Void,
            evidence_url: "https://example.org/evidence/1",
            how: types.Expired,
          },
        },
        mock.record_ada,
      ),
      mock.payout(mock.sink_address(), 2 * bet_mock.terms().bond),
      mock.payout(mock.requester(), mock.reward),
    ],
  }
  rules.validate_spend(QExpire, tx, mock.question_ref(), mock.proposal_policy)
}
