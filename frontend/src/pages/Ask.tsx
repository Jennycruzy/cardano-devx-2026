import { useEffect, useMemo, useState } from "react";
import { fetchSettings } from "@off/settings";
import { useNavigate } from "react-router-dom";
import { useChain, useWallet } from "../app/state";
import * as act from "../app/actions";
import { Act, useToast } from "../components/ui";
import { ada, parseAda } from "../lib/format";
import { minRewardFor } from "../lib/reward";
import { checkQuestion, fmtUtc, TEMPLATES, type QuestionForm } from "../lib/questionRule";

const EMPTY: QuestionForm = { text: "", source: "", fallbackSource: "", eventTimeUtc: "", voidRule: "" };
/** Bets open this long after a question is asked, which is when it can no longer be taken back. */
const BETS_OPEN_AFTER_MS = 15 * 60_000;
const ANSWER_WINDOW_AFTER_EVENT_MS = 2 * 3600_000;

export default function Ask() {
  const { protocol, now } = useChain();
  const w = useWallet();
  const say = useToast();
  const nav = useNavigate();
  const [form, setForm] = useState<QuestionForm>(EMPTY);
  const [reward, setReward] = useState("70");
  // the reward must carry a fee of at least 1.2 ADA (or none): read the fee from the live terms
  const [feeBps, setFeeBps] = useState<number | null>(null);
  useEffect(() => {
    if (!protocol) return;
    fetchSettings(protocol.ctx).then((s) => setFeeBps(s.state.terms.feeBps)).catch(() => undefined);
  }, [protocol]);
  const minReward = minRewardFor(feeBps);
  const [touched, setTouched] = useState<Partial<Record<keyof QuestionForm | "reward", boolean>>>({});
  const result = useMemo(() => checkQuestion(form, now), [form, now]);
  const rewardL = parseAda(reward);
  const rewardErr = rewardL === undefined ? "Enter an amount like 5." : rewardL < minReward ? `The reward must be at least ${ada(minReward)}, so that its fee is large enough to pay out.` : null;
  const set = (k: keyof QuestionForm) => (v: string) => { setForm((f) => ({ ...f, [k]: v })); setTouched((t) => ({ ...t, [k]: true })); };
  const err = (k: keyof QuestionForm) => (touched[k] && !result.ok ? result.errors[k] : undefined);

  const field = (k: keyof QuestionForm, label: string, hint: string, multi = false, placeholder = "") => (
    <div className={`field${err(k) ? " bad" : ""}`}>
      <label htmlFor={k}>{label}</label>
      {multi ? (
        <textarea id={k} value={form[k]} placeholder={placeholder} onChange={(e) => set(k)(e.target.value)} aria-invalid={!!err(k)} />
      ) : (
        <input id={k} value={form[k]} placeholder={placeholder} onChange={(e) => set(k)(e.target.value)} aria-invalid={!!err(k)} />
      )}
      {err(k) ? <div className="err" role="alert">{err(k)}</div> : <div className="hint">{hint}</div>}
    </div>
  );

  return (
    <div className="narrow">
      <h1>Ask a question</h1>
      <p className="muted">A good question has one answer that anyone can look up. Five checks keep it that way before anything is signed.</p>
      <div className="row" style={{ marginBottom: 20 }}>
        <span className="small muted">Start from</span>
        {TEMPLATES.map((t) => (
          <button key={t.label} className="btn ghost small" onClick={() => { setForm(t.make(Date.now())); setTouched({}); }}>{t.label}</button>
        ))}
      </div>
      <div className="panel">
        {field("text", "The question", "A yes or no question with a number to check. Opinion words like good, best or likely are refused.", true, "Is the ADA/USD price on CoinGecko at or above 0.1200 USD at 14:00 UTC on 2026-12-20?")}
        {field("source", "One named source", "A link to the exact page, or a known source such as CoinGecko or Cardanoscan. Posts and news are not accepted: they can be edited or deleted.", false, "https://www.coingecko.com/en/coins/cardano")}
        {field("fallbackSource", "A fallback source", "Used if the first is unavailable. It must be a different source.", false, "https://www.kraken.com/prices/cardano")}
        {field("eventTimeUtc", "The exact time, in UTC", `Like ${fmtUtc(Date.now() + 86_400_000)}. At least 10 minutes from now.`, false, fmtUtc(Date.now() + 86_400_000))}
        {field("voidRule", "When it is void", "Say exactly what voids it, for example the source being unavailable at that time. A void question refunds every bet.", true, "Void if either source is unavailable or the two prices differ by more than 1% at that time.")}
        <div className={`field${touched.reward && rewardErr ? " bad" : ""}`}>
          <label htmlFor="reward">Reward for a correct answer (ADA)</label>
          <input id="reward" inputMode="decimal" value={reward} onChange={(e) => { setReward(e.target.value); setTouched((t) => ({ ...t, reward: true })); }} />
          {touched.reward && rewardErr ? <div className="err">{rewardErr}</div> : <div className="hint">At least {ada(minReward)}. You lock it now. It goes to whoever answers correctly, or back to you if you take the question back before bets open.</div>}
        </div>
        <Act
          big
          disabled={!w.signer || !protocol}
          title={!w.signer ? "Make a test wallet first." : undefined}
          onClick={async () => {
            setTouched({ text: true, source: true, fallbackSource: true, eventTimeUtc: true, voidRule: true, reward: true });
            if (!result.ok || rewardErr || !protocol || !w.signer) throw new Error("Fix the highlighted fields first.");
            const t = Date.now();
            const { id } = await act.askQuestion({ p: protocol, signer: w.signer, run: w.run }, {
              text: result.text,
              source: result.source,
              eventTime: result.eventTime,
              voidRule: result.voidRule,
              reward: rewardL!,
              answerBy: result.eventTime + ANSWER_WINDOW_AFTER_EVENT_MS,
              cancelBy: Math.min(result.eventTime, t + BETS_OPEN_AFTER_MS),
            });
            say(`Question asked: ${ada(rewardL!)} locked as the reward.`);
            nav(`/app/q/${id}`);
          }}
        >Ask for {rewardErr ? "…" : ada(rewardL!)}</Act>
        {!w.signer && <p className="small muted" style={{ marginTop: 10 }}>Make a test wallet from the button at the top to ask.</p>}
      </div>
    </div>
  );
}
