---
name: advisory-modes
description: Five on-demand advisory responses, each with a fixed output structure - clarify first, backplan from the goal, expert lens, decision table, mine the material. Trigger when the user names one of them or explicitly asks to "ask me a few questions first / plan backwards from the result / evaluate this as a domain expert / compare the options / get more than a summary from this material". All five run in this session; none delegates.
---

<!-- [2026-12-19]-[initial version: five in-session advisory templates with fixed output structure]-[unannotated by design: stays out of the SKILLS table; bodies load only when named] -->
# Advisory Modes

Purpose: the user wants the result of a way of thinking, not just an answer. Each mode has fixed steps and a fixed output structure; once a mode is entered, read its reference before executing.

| Mode | Enter when | Tools | Reference |
|---|---|---|---|
| Clarify first | the user wants you to hold the answer and ask first | `ask_user_question` | `references/clarify-first.md` |
| Backplan | the user gives a concrete result and wants the path, the most efficient route, "the next three steps", or the strategic trade-offs | `timeline_tree` / `timeline_tasks` (when the goal is multi-step and executable) | `references/backplan.md` |
| Expert lens | the user wants their current approach evaluated as a domain expert would | — | `references/expert-lens.md` |
| Decision table | the user is torn between two or more options | — | `references/decision-table.md` |
| Mine the material | the user hands over an article / book / transcript / document and wants more than a summary | `web_fetch` / file read | `references/mine-material.md` |

## Common rules

- **Enter only when named or explicitly matched.** None of these modes is default behavior — in particular "clarify first" must not turn into three questions before every answer. The default is still to get to work.
- **Conclusion first**: every mode gives its conclusion before the derivation.
- **Language**: reply in the session's language preference.
- **Stackable**: before any mode, if what is missing is decisive information, run "clarify first" for one round, then enter the main mode.
- **No delegation**: all five modes complete in this session. Adversarial review that needs an independent viewpoint is `sharp-review`, not here.
- **Fallback when a tool is absent**: if a tool listed above does not exist in the current session, output the corresponding content directly — no tree, no tasks.
