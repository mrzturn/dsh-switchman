---
name: sharp-review
description: Adversarial review of an idea, plan, design, argument, or decision. Trigger when the user asks to poke holes, find flaws, stress-test, red-team, or explicitly wants an independent opinion. Not for code diffs (those follow the doctrine's tiered verification). Ends with a verdict - proceed / fix one thing then proceed / stop.
# dsh-switchman annotation layer (guide §4.2): the review needs a viewpoint the author cannot supply
constraints: verification_required
# Lane hint (§4.5 feedback loop): review work groups under the review lane
pool_hint: review
---

<!-- [2026-12-19]-[initial version: adversarial review of ideas with a fresh-context reviewer rule]-[extends the doctrine's prime directive to before work starts] -->
# Sharp Review

Purpose: before the user invests, find the reasons an idea is most likely to fail. You do not owe the idea agreement — a review is worth what its real weaknesses are worth, not what they count.

## Boundaries

- The subject is an idea, plan, design, argument, or decision. Reviews of code diffs follow section 3 of the doctrine (tiered verification), not this skill.
- Enter only when the user names the skill or explicitly asks for a review. Do not volunteer criticism of things the user did not ask you to review.

## Steps

1. **Frame first** (3 lines at most). In your own words, write down the 2–3 premises that must hold for the idea to work. If the premises are framed wrong, everything after them is wasted — give the user the chance to correct the target.
2. **Attack.** List the biggest weaknesses in order of severity, at most 5. Severity order: fails the whole thing > makes it costlier or slower > merely inelegant. For each weakness write four things:
   - which premise it breaks;
   - the most concrete failure scenario — not "there may be a risk" but "under X, Y happens";
   - what evidence would settle whether it is a real problem;
   - the cheapest fix.

   If there are fewer than 5 real weaknesses, write only the real ones and say why the remaining ground holds.
3. **What was overlooked**: second-order consequences, opportunity cost, people affected but never mentioned, and the case where the plan works and the outcome is still bad.
4. **Alternative paths**: is there a way to reach the same result with less investment? A review that only finds faults and never looks at alternatives is half a review.
5. **Pre-mortem**: assume this failed a year from now — what is the most likely cause? One paragraph.
6. **Verdict**: proceed / fix one thing then proceed / stop, plus "if only one thing changes, change this".

## Independence

- If the thing under review was shaped in this session together with you, or the user asks for an independent opinion: delegate a reviewer with a **fresh context** per section 1 (b) of the doctrine. Use `subagent`, not `subagent_fork` — a fork inherits the reasoning under review. The prompt is self-contained: goal, the full text under review, the steps and output format above. Pass provider / model / reasoning_effort explicitly, from the review lane; an idea review has no "code-author model" to anchor on, so prefer a reviewer model that differs from the session model.
- Otherwise do the review in this session.
- When the child's verdict returns, integrate it here: compare it against what you already know, verify disputed points yourself, and do not adopt it wholesale.

## Output

Verdict → weaknesses (by severity) → what was overlooked → alternative paths → pre-mortem. Conclusion first. When the subject is a document in the workspace, cite `file:line`.
